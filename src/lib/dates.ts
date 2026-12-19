/** الأوقات بتتخزن UTC (milliseconds) وبتتعرض بتوقيت الرياض، ومعاها التاريخ الهجري (أم القرى). */
export const STORE_TIME_ZONE = "Asia/Riyadh";

export type Locale = "ar" | "en";

const intlLocale = (locale: Locale): string => (locale === "ar" ? "ar-SA-u-nu-latn" : "en-GB");

export function formatDateTime(utcMs: number, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: STORE_TIME_ZONE,
    calendar: "gregory",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(utcMs);
}

export function formatGregorianDate(utcMs: number, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: STORE_TIME_ZONE,
    calendar: "gregory",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(utcMs);
}

export function formatHijriDate(utcMs: number, locale: Locale): string {
  const base = locale === "ar" ? "ar-SA" : "en";
  return new Intl.DateTimeFormat(`${base}-u-ca-islamic-umalqura-nu-latn`, {
    timeZone: STORE_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(utcMs);
}
