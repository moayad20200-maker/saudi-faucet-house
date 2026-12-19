/**
 * المبالغ في المشروع كله integer بالهللة (1 ر.س = 100 هللة). ممنوع float.
 * النوع Halalas "branded" عشان TypeScript يمنع خلط رقم عادي بمبلغ بالغلط.
 */
export type Halalas = number & { readonly __brand: "Halalas" };

export function halalas(value: number): Halalas {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`المبلغ لازم يكون integer بالهللة: ${String(value)}`);
  }
  return value as Halalas;
}

/** يحوّل نص زي "1,234.50" أو "١٢٣٫٥" (من فورم لوحة التحكم) لهللات من غير float. */
export function parseRiyals(input: string): Halalas {
  const ascii = input
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫]/g, ".")
    .replace(/[,٬\s]/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(ascii);
  if (!match) throw new RangeError(`مبلغ غير صالح: ${input}`);
  const whole = match[1] ?? "0";
  const fraction = (match[2] ?? "").padEnd(2, "0");
  return halalas(Number(whole) * 100 + Number(fraction));
}

export function sum(values: readonly Halalas[]): Halalas {
  return halalas(values.reduce<number>((acc, v) => acc + v, 0));
}

/** عرض المبلغ: 123450 ← "1,234.50" (أرقام لاتينية زي المتعارف في المتاجر السعودية). */
export function formatAmount(value: Halalas): string {
  const negative = value < 0;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / 100).toLocaleString("en-US");
  const fraction = String(abs % 100).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}
