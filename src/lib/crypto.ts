/** أدوات تشفير على Web Crypto (متاحة في Workers وNode 22). */
const encoder = new TextEncoder();

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error("hex غير صالح");
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function randomToken(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

/** مقارنة في وقت ثابت عشان ما نسرّبش معلومات بالتوقيت. */
export function timingSafeEqual(a: string, b: string): boolean {
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/**
 * تخزين كلمة السر بالشكل: pbkdf2-sha256 ثم iterations ثم salt ثم hash، مفصولين بعلامة الدولار.
 * عدد الـ iterations متخزن مع كل hash، فممكن نزوّده بعدين من غير ما نكسر الحسابات القديمة.
 * الـ pepper سر من Wrangler Secrets بيتضاف لكلمة السر قبل الـ hash.
 */
async function derive(
  password: string,
  pepper: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password + pepper),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

/** تشفير حقل حساس (زي سر الـ TOTP) بـ AES-256-GCM. المفتاح 32 byte بصيغة hex من Wrangler Secrets. */
async function aesKey(keyHex: string): Promise<CryptoKey> {
  const raw = hexToBytes(keyHex);
  if (raw.length !== 32) throw new Error("ENCRYPTION_KEY لازم يكون 32 byte (64 حرف hex)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptField(plain: string, keyHex: string): Promise<string> {
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await aesKey(keyHex),
    encoder.encode(plain),
  );
  return `v1.${bytesToHex(iv)}.${bytesToHex(new Uint8Array(data))}`;
}

export async function decryptField(stored: string, keyHex: string): Promise<string> {
  const [version, ivHex, dataHex] = stored.split(".");
  if (version !== "v1" || !ivHex || !dataHex) throw new Error("صيغة تشفير غير معروفة");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: hexToBytes(ivHex) },
    await aesKey(keyHex),
    hexToBytes(dataHex),
  );
  return new TextDecoder().decode(plain);
}

/** HMAC-SHA256 (لـ ip_hash وغيره): ما ينفعش يترجع للأصل من غير المفتاح. */
export async function hmacHex(message: string, keyHex: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    hexToBytes(keyHex),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

const SEP = "$";

export async function hashPassword(
  password: string,
  pepper: string,
  iterations: number,
): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const hash = await derive(password, pepper, salt, iterations);
  return ["pbkdf2-sha256", String(iterations), bytesToHex(salt), hash].join(SEP);
}

export async function verifyPassword(
  password: string,
  pepper: string,
  stored: string,
): Promise<boolean> {
  const [scheme, iter, saltHex, hash] = stored.split(SEP);
  const iterations = Number(iter);
  if (scheme !== "pbkdf2-sha256" || !saltHex || !hash || !Number.isSafeInteger(iterations)) {
    return false;
  }
  const candidate = await derive(password, pepper, hexToBytes(saltHex), iterations);
  return timingSafeEqual(candidate, hash);
}

/**
 * hash وهمي بنفس الشكل والتكلفة عند التحقق، من غير ما نحسب PBKDF2 مرتين.
 * بيستخدم لما الإيميل مش موجود، عشان الوقت يبقى زي الحساب الحقيقي.
 */
export function dummyPasswordHash(iterations: number): string {
  return ["pbkdf2-sha256", String(iterations), randomToken(16), randomToken(32)].join(SEP);
}
