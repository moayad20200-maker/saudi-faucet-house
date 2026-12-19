import { halalas, sum, type Halalas } from "./money";

/**
 * قاعدة الضريبة المعتمدة (docs/phase-0/03-review-ar.md، القرار 2):
 * الأسعار شاملة 15%. الضريبة بتتحسب لكل سطر بتقريب half-up بأعداد صحيحة بس:
 *   vat = floor((gross × 15 + 57) / 115)
 * وضريبة الفاتورة = مجموع ضرايب السطور. الشحن ورسوم الـ COD سطور بنفس القاعدة.
 */
export const VAT_RATE_BP = 1500; // 15.00% بالـ basis points

export function vatFromGross(gross: Halalas): Halalas {
  if (gross < 0) throw new RangeError("إجمالي السطر ما ينفعش يكون سالب");
  // (gross*15 + 57) / 115 = gross*15/115 + 0.4956… ← half-up لأقرب هللة
  return halalas(Math.floor((gross * 15 + 57) / 115));
}

export interface LineInput {
  readonly unitPrice: Halalas; // شامل الضريبة
  readonly qty: number;
  readonly discount?: Halalas; // نصيب السطر من الخصم (شامل الضريبة)
}

export interface LineTotals {
  readonly gross: Halalas;
  readonly vat: Halalas;
  readonly net: Halalas;
}

export function lineTotals(line: LineInput): LineTotals {
  if (!Number.isSafeInteger(line.qty) || line.qty <= 0) {
    throw new RangeError("الكمية لازم تكون رقم صحيح موجب");
  }
  if (line.unitPrice < 0) throw new RangeError("السعر ما ينفعش يكون سالب");
  const discount = line.discount ?? halalas(0);
  const lineTotal = line.unitPrice * line.qty;
  if (discount < 0 || discount > lineTotal) {
    throw new RangeError("خصم السطر لازم يكون بين صفر وإجمالي السطر");
  }
  const gross = halalas(lineTotal - discount);
  const vat = vatFromGross(gross);
  return { gross, vat, net: halalas(gross - vat) };
}

export interface DocumentTotals {
  readonly lines: readonly LineTotals[];
  readonly gross: Halalas;
  readonly vat: Halalas;
  readonly net: Halalas;
}

export function documentTotals(lines: readonly LineInput[]): DocumentTotals {
  const computed = lines.map(lineTotals);
  return {
    lines: computed,
    gross: sum(computed.map((l) => l.gross)),
    vat: sum(computed.map((l) => l.vat)),
    net: sum(computed.map((l) => l.net)),
  };
}

/**
 * توزيع خصم على السطور بنسبة إجمالي كل سطر (largest remainder):
 * مجموع الأنصبة = الخصم بالظبط، ومفيش سطر ياخد أكتر من إجماليه.
 * خصم أكبر من الإجمالي أو وزن سالب = خطأ (الحد الأقصى للخصم مسؤولية اللي بينادي).
 */
export function allocateDiscount(discount: Halalas, weights: readonly Halalas[]): Halalas[] {
  const total = weights.reduce<number>((a, w) => a + w, 0);
  if (discount < 0) throw new RangeError("الخصم ما ينفعش يكون سالب");
  if (weights.some((w) => w < 0)) throw new RangeError("الأوزان ما ينفعش تكون سالبة");
  if (discount > total) throw new RangeError("الخصم أكبر من الإجمالي");
  if (total === 0 || discount === 0) return weights.map(() => halalas(0));
  const capped = BigInt(discount);
  const big = BigInt(total);
  // BigInt عشان capped × w ممكن يعدّي 2^53 في الطلبات الكبيرة
  const raw = weights.map((w, i) => {
    const product = capped * BigInt(w);
    return { i, floor: product / big, rem: product % big };
  });
  let left = capped - raw.reduce((a, r) => a + r.floor, 0n);
  const result = raw.map((r) => r.floor);
  const order = [...raw].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  for (const r of order) {
    if (left <= 0n) break;
    result[r.i] = (result[r.i] ?? 0n) + 1n;
    left--;
  }
  return result.map((v) => halalas(Number(v)));
}
