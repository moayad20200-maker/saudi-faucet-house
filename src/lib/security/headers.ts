import type { MiddlewareHandler } from "hono";
import { secureHeaders } from "hono/secure-headers";
import type { AppEnv } from "../../types";

/**
 * CSP صارمة من غير inline ومن غير nonce (عشان الصفحات تقدر تتكاش على الـ edge، القرار 8):
 * سكربتات وستايلات من نفس الدومين بس. ممنوع style="" و onclick="" في الـ HTML.
 */
export const securityHeaders = secureHeaders({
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

/** noindex لكل الصفحات طول ما ALLOW_INDEXING=false (والـ staging دايماً). */
export const robotsHeader: MiddlewareHandler<AppEnv> = async (c, next) => {
  await next();
  if (!c.get("config").ALLOW_INDEXING) {
    c.header("X-Robots-Tag", "noindex, nofollow");
  }
};
