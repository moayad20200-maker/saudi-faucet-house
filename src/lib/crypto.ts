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
