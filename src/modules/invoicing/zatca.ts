import { formatAmount, type Halalas } from "../../lib/money";

/**
 * QR الفاتورة المبسطة (المرحلة الأولى من الفوترة الإلكترونية - ZATCA):
 * TLV = [رقم الحقل 1 بايت][الطول 1 بايت][القيمة UTF-8]، والكل base64.
 *   1 اسم البائع، 2 الرقم الضريبي، 3 وقت الإصدار ISO 8601، 4 الإجمالي شامل الضريبة، 5 الضريبة.
 * الربط مع منصة "فاتورة" (المرحلة التانية) هيتضاف كـ adapter من غير ما يغيّر الدالة دي.
 */
export interface QrFields {
  readonly sellerName: string;
  readonly vatNumber: string;
  readonly issuedAtMs: number;
  readonly totalHalalas: Halalas;
  readonly vatHalalas: Halalas;
}

const plain = (v: Halalas) => formatAmount(v).replace(/,/g, "");

export function zatcaTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function encodeTlv(values: readonly string[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: number[] = [];
  values.forEach((value, index) => {
    const bytes = encoder.encode(value);
    if (bytes.length > 255) throw new RangeError(`حقل ${String(index + 1)} أطول من 255 بايت`);
    parts.push(index + 1, bytes.length, ...bytes);
  });
  return Uint8Array.from(parts);
}

export function decodeTlv(bytes: Uint8Array): Map<number, string> {
  const decoder = new TextDecoder();
  const out = new Map<number, string>();
  let i = 0;
  while (i + 2 <= bytes.length) {
    const tag = bytes[i] ?? 0;
    const len = bytes[i + 1] ?? 0;
    out.set(tag, decoder.decode(bytes.slice(i + 2, i + 2 + len)));
    i += 2 + len;
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function zatcaQrBase64(f: QrFields): string {
  if (!/^3\d{13}3$/.test(f.vatNumber))
    throw new RangeError("الرقم الضريبي لازم 15 رقم يبدأ وينتهي بـ 3");
  return toBase64(
    encodeTlv([
      f.sellerName,
      f.vatNumber,
      zatcaTimestamp(f.issuedAtMs),
      plain(f.totalHalalas),
      plain(f.vatHalalas),
    ]),
  );
}

/** JSON بترتيب مفاتيح ثابت، عشان الـ hash يطلع نفسه دايماً لنفس البيانات. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** hash المستند = SHA-256(hash اللي قبله + محتواه)، فأي تعديل في أي فاتورة قديمة بيكسر السلسلة. */
export async function chainHash(prevHash: string, content: unknown): Promise<string> {
  const data = new TextEncoder().encode(`${prevHash}\n${canonicalJson(content)}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** أول مستند في السلسلة بيبدأ من الـ hash ده (SHA-256 لـ "0" زي ما ZATCA بتعمل في المرحلة التانية). */
export const GENESIS_HASH = "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9";
