import { halalas, sum, type Halalas } from "../../lib/money";
import { allocateDiscount, lineTotals, type LineTotals } from "../../lib/vat";

/**
 * حساب الطلب كله (دالة خالصة، السيرفر بيعيد الحساب دايماً ومش بيصدّق أي رقم من المتصفح).
 * الترتيب الثابت (docs/phase-0/03-review-ar.md، القرار 3):
 *   سعر المنتج (بعد عرضه) ← الكوبون (واحد بس) ← الشحن المجاني (على المبلغ بعد الخصم) ← رسوم الـ COD.
 * الأسعار شاملة الضريبة، والضريبة لكل سطر، والشحن والـ COD سطور بنفس القاعدة.
 */
export interface PricedLineInput {
  readonly unitPrice: Halalas;
  readonly qty: number;
  readonly weightG: number | null;
}

export interface CouponRule {
  readonly kind: "percent" | "fixed";
  readonly valueBp: number | null; // للنسبة: 1000 = 10%
  readonly valueHalalas: Halalas | null; // للمبلغ الثابت
  readonly maxDiscountHalalas: Halalas | null;
  readonly minSubtotalHalalas: Halalas | null;
}

export interface ShippingRate {
  readonly baseHalalas: Halalas; // أول كيلو
  readonly perKgHalalas: Halalas; // كل كيلو زيادة
}

export interface PricingSettings {
  readonly freeShippingThresholdHalalas: Halalas | null;
  readonly codFeeHalalas: Halalas;
}

export interface PricingInput {
  readonly lines: readonly PricedLineInput[];
  readonly coupon: CouponRule | null;
  readonly shipping: ShippingRate | null; // null = المدينة لسه مش متحددة أو مفيش سعر ليها
  readonly settings: PricingSettings;
  readonly cod: boolean;
}

export interface PricedLine extends LineTotals {
  readonly discount: Halalas;
}

export interface Quote {
  readonly lines: readonly PricedLine[];
  readonly subtotal: Halalas; // المنتجات قبل الخصم (شامل الضريبة)
  readonly discount: Halalas;
  readonly couponIssue: "min_subtotal" | null;
  readonly weightKg: number;
  readonly shipping: Halalas;
  readonly shippingLine: LineTotals | null;
  readonly freeShipping: boolean;
  readonly codFee: Halalas;
  readonly codLine: LineTotals | null;
  readonly total: Halalas;
  readonly vat: Halalas;
  readonly net: Halalas;
  /** فاضل كام على الشحن المجاني (null لو مفيش حد أو اتحقق). */
  readonly toFreeShipping: Halalas | null;
}

export function couponDiscount(rule: CouponRule, subtotal: Halalas): Halalas {
  if (rule.minSubtotalHalalas !== null && subtotal < rule.minSubtotalHalalas) return halalas(0);
  let amount =
    rule.kind === "percent"
      ? Math.floor((subtotal * (rule.valueBp ?? 0)) / 10_000)
      : (rule.valueHalalas ?? 0);
  if (rule.maxDiscountHalalas !== null) amount = Math.min(amount, rule.maxDiscountHalalas);
  return halalas(Math.max(0, Math.min(amount, subtotal)));
}

/** الوزن بالكيلو مقرّب لفوق؛ أقل حاجة كيلو واحد. */
export function chargeableKg(lines: readonly PricedLineInput[]): number {
  const grams = lines.reduce((acc, l) => acc + (l.weightG ?? 0) * l.qty, 0);
  return Math.max(1, Math.ceil(grams / 1000));
}

export function shippingCost(rate: ShippingRate, kg: number): Halalas {
  return halalas(rate.baseHalalas + rate.perKgHalalas * Math.max(0, kg - 1));
}

export function quote(input: PricingInput): Quote {
  if (input.lines.length === 0) throw new RangeError("السلة فاضية");
  const grossLines = input.lines.map((l) => halalas(l.unitPrice * l.qty));
  const subtotal = sum(grossLines);

  const discount = input.coupon ? couponDiscount(input.coupon, subtotal) : halalas(0);
  const couponIssue =
    input.coupon?.minSubtotalHalalas != null && subtotal < input.coupon.minSubtotalHalalas
      ? "min_subtotal"
      : null;
  const shares = allocateDiscount(discount, grossLines);
  const lines = input.lines.map((l, i) => {
    const share = shares[i] ?? halalas(0);
    return {
      ...lineTotals({ unitPrice: l.unitPrice, qty: l.qty, discount: share }),
      discount: share,
    };
  });
  const afterDiscount = halalas(subtotal - discount);

  const threshold = input.settings.freeShippingThresholdHalalas;
  const freeShipping = threshold !== null && afterDiscount >= threshold;
  const weightKg = chargeableKg(input.lines);
  const shipping =
    input.shipping && !freeShipping ? shippingCost(input.shipping, weightKg) : halalas(0);
  const shippingLine = shipping > 0 ? lineTotals({ unitPrice: shipping, qty: 1 }) : null;

  const codFee = input.cod ? input.settings.codFeeHalalas : halalas(0);
  const codLine = codFee > 0 ? lineTotals({ unitPrice: codFee, qty: 1 }) : null;

  const all: LineTotals[] = [...lines];
  if (shippingLine) all.push(shippingLine);
  if (codLine) all.push(codLine);

  return {
    lines,
    subtotal,
    discount,
    couponIssue,
    weightKg,
    shipping,
    shippingLine,
    freeShipping,
    codFee,
    codLine,
    total: sum(all.map((l) => l.gross)),
    vat: sum(all.map((l) => l.vat)),
    net: sum(all.map((l) => l.net)),
    toFreeShipping: threshold !== null && !freeShipping ? halalas(threshold - afterDiscount) : null,
  };
}
