import { STORE_TIME_ZONE } from "./dates";

/**
 * مدة التوصيل المتوقعة بأيام العمل: الويكند في السعودية جمعة وسبت، والإجازات الرسمية من لوحة التحكم.
 * الأيام بتتحسب بتاريخ الرياض (YYYY-MM-DD) عشان ما يحصلش لخبطة حوالين نص الليل UTC.
 */
export function riyadhDate(utcMs: number): string {
  // en-CA بيطلع الصيغة YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: STORE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(utcMs);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isBusinessDay(date: string, holidays: ReadonlySet<string>): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 5 = جمعة، 6 = سبت
  return day !== 5 && day !== 6 && !holidays.has(date);
}

/** أول يوم عمل بعد `count` يوم عمل من التاريخ (التاريخ نفسه مش محسوب). */
export function addBusinessDays(
  date: string,
  count: number,
  holidays: ReadonlySet<string>,
): string {
  if (!Number.isInteger(count) || count < 0) throw new RangeError("عدد الأيام لازم يكون صحيح موجب");
  let current = date;
  let left = count;
  // حد أمان: لو الإجازات غلط وكلها مقفولة، ما نلفّش للأبد.
  for (let guard = 0; guard < 400; guard++) {
    if (left === 0 && isBusinessDay(current, holidays)) return current;
    current = addDays(current, 1);
    if (isBusinessDay(current, holidays)) left = Math.max(0, left - 1);
  }
  throw new RangeError("مفيش أيام عمل كفاية في الإجازات المضبوطة");
}

export interface DeliveryWindow {
  readonly from: string;
  readonly to: string;
}

/** تجهيز + شحن: من (تجهيز + أقل مدة) لحد (تجهيز + أطول مدة) أيام عمل. */
export function deliveryWindow(
  nowMs: number,
  processingDays: number,
  minDays: number,
  maxDays: number,
  holidays: ReadonlySet<string>,
): DeliveryWindow {
  const today = riyadhDate(nowMs);
  return {
    from: addBusinessDays(today, processingDays + minDays, holidays),
    to: addBusinessDays(today, processingDays + Math.max(minDays, maxDays), holidays),
  };
}
