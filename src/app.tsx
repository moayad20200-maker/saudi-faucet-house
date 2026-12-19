import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { csrf } from "hono/csrf";
import { readConfig } from "./env";
import { localeFromPath, t } from "./i18n";
import { hmacHex } from "./lib/crypto";
import { robotsHeader, securityHeaders } from "./lib/security/headers";
import { catalogAdminRoutes } from "./modules/catalog/admin-routes";
import { adminRoutes } from "./modules/admin/routes";
import { authRoutes } from "./modules/auth/routes";
import { storefrontRoutes } from "./modules/storefront/routes";
import { checkoutRoutes } from "./modules/checkout/routes";
import { ordersAdminRoutes } from "./modules/orders/admin-routes";
import { maintenanceMode, systemRoutes } from "./modules/system/routes";
import { CenteredLayout } from "./ui/layout";
import type { AppEnv } from "./types";

export function createApp() {
  const app = new Hono<AppEnv>();

  // 0) هيدرز الأمان أول حاجة، عشان حتى صفحة الخطأ (لو الإعدادات ناقصة) تطلع بيها.
  app.use(securityHeaders);
  // 1) الإعدادات واللغة وبصمة الـ IP (HMAC، مش الـ IP نفسه).
  app.use(async (c, next) => {
    const config = readConfig(c.env);
    c.set("config", config);
    c.set("locale", localeFromPath(c.req.path));
    const ip = c.req.header("cf-connecting-ip") ?? "local";
    c.set("ipHash", (await hmacHex(ip, config.HMAC_KEY)).slice(0, 32));
    await next();
  });
  app.use(robotsHeader);
  // 2) CSRF: أي POST من فورم لازم يكون من نفس الدومين (Origin / Sec-Fetch-Site).
  app.use(csrf());
  app.use(maintenanceMode);

  app.route("/", systemRoutes);
  app.route("/admin", authRoutes);
  app.route("/admin", adminRoutes);
  app.route("/admin", catalogAdminRoutes);
  app.route("/admin", ordersAdminRoutes);
  app.route("/", checkoutRoutes);
  app.route("/", storefrontRoutes);

  app.notFound((c) => {
    const locale = c.get("locale");
    const m = t(locale);
    return c.html(
      <CenteredLayout locale={locale} title={m.notFoundTitle} noindex>
        <div class="rounded-card border border-line bg-surface p-8 text-center">
          <h1 class="mb-3 text-2xl font-bold">{m.notFoundTitle}</h1>
          <p class="mb-6 text-muted">{m.notFoundBody}</p>
          <a href={locale === "en" ? "/en" : "/"} class="font-semibold underline">
            {m.backHome}
          </a>
        </div>
      </CenteredLayout>,
      404,
    );
  });

  app.onError((err, c) => {
    // أخطاء مقصودة (زي رفض CSRF بـ 403) بترجع بالـ status بتاعها.
    if (err instanceof HTTPException) return err.getResponse();
    // بيظهر في Workers Logs (observability). ما بنعرضش تفاصيل الخطأ للزائر.
    console.error(
      JSON.stringify({ level: "error", path: c.req.path, message: err.message, stack: err.stack }),
    );
    const locale = localeFromPath(c.req.path);
    const m = t(locale);
    return c.html(
      <CenteredLayout locale={locale} title={m.errorTitle} noindex>
        <div class="rounded-card border border-line bg-surface p-8 text-center">
          <h1 class="mb-3 text-2xl font-bold">{m.errorTitle}</h1>
          <p class="text-muted">{m.errorBody}</p>
        </div>
      </CenteredLayout>,
      500,
    );
  });

  return app;
}
