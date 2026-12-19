import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "../../types";

/**
 * CSP صارمة من غير inline ومن غير nonce (عشان الصفحات تقدر تتكاش على الـ edge، القرار 8):
 * سكربتات وستايلات من نفس الدومين بس. ممنوع style="" و onclick="" في الـ HTML.
 */
const baseSecurityHeaders = secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    connectSrc: ["'self'"],
    fontSrc: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
    imgSrc: ["'self'", "data:"],
    manifestSrc: ["'self'"],
    objectSrc: ["'none'"],
    scriptSrc: ["'self'"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'"],
    styleSrcAttr: ["'none'"],
    upgradeInsecureRequests: [],
  },
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  xFrameOptions: "DENY",
  referrerPolicy: "strict-origin-when-cross-origin",
  permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [] },
});

const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * الهيدرز الأساسية، والصفحة اللي فيها Turnstile (صفحة الطلب بس) بتضيف دومينه للسكربت والـ iframe
 * (توثيق Cloudflare: Turnstile CSP). باقي الصفحات بتفضل 'self' بس.
 */
export const securityHeaders: MiddlewareHandler<AppEnv> = async (c, next) => {
  await baseSecurityHeaders(c, next);
  if (c.get("turnstile")) {
    const csp = c.res.headers.get("Content-Security-Policy") ?? "";
    c.res.headers.set(
      "Content-Security-Policy",
      csp
        .replace("script-src 'self'", `script-src 'self' ${TURNSTILE_ORIGIN}`)
        .replace("default-src 'self'", `default-src 'self'; frame-src ${TURNSTILE_ORIGIN}`),
    );
  }
};

/** noindex لكل الصفحات طول ما ALLOW_INDEXING=false (والـ staging دايماً). */
export const robotsHeader: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  if (!c.get("config").ALLOW_INDEXING) {
    c.header("X-Robots-Tag", "noindex, nofollow");
  }
};
