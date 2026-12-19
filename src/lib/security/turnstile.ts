/**
 * التحقق من Turnstile على السيرفر (Siteverify). الويدجت لوحده ما بيحميش الفورم.
 * التوثيق: developers.cloudflare.com/turnstile/get-started/server-side-validation
 */
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileMode = "enforce" | "off" | "misconfigured";

/**
 * من غير مفاتيح: التطوير والـ staging بيكمّلوا، لكن الإنتاج بيرفض الطلبات لحد ما المفاتيح تتحط.
 * مفتاح واحد من الاتنين بس = إعداد ناقص (الويدجت مش هيظهر والتحقق هيفشل دايماً).
 */
export function turnstileMode(
  environment: string,
  secret: string | undefined,
  siteKey: string | undefined,
): TurnstileMode {
  if (secret && siteKey) return "enforce";
  if (secret || siteKey) return "misconfigured";
  return environment === "production" ? "misconfigured" : "off";
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  if (!token || token.length > 2048) return false;
  try {
    const res = await fetcher(SITEVERIFY, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        secret,
        response: token,
        ...(remoteIp ? { remoteip: remoteIp } : {}),
      }),
    });
    const data: unknown = await res.json();
    return (
      typeof data === "object" && data !== null && (data as { success?: unknown }).success === true
    );
  } catch {
    return false;
  }
}
