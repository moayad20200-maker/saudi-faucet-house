import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { t } from "../../i18n";
import { localeFromPath } from "../../i18n";
import { CenteredLayout } from "../../ui/layout";
import type { AppEnv } from "../../types";

export const systemRoutes = new Hono<AppEnv>();

/** فحص الصحة: بيتأكد إن الـ Worker شغال وقاعدة البيانات بترد. من غير أي بيانات حساسة. */
systemRoutes.get("/health", async (c) => {
  const started = Date.now();
  let db: "ok" | "error" = "ok";
  try {
    await c.env.DB.prepare("SELECT 1").first();
  } catch {
    db = "error";
  }
  c.header("Cache-Control", "no-store");
  return c.json(
    {
      status: db === "ok" ? "ok" : "degraded",
      db,
      environment: c.get("config").ENVIRONMENT,
      ms: Date.now() - started,
    },
    db === "ok" ? 200 : 503,
  );
});

systemRoutes.get("/robots.txt", (c) => {
  const { ALLOW_INDEXING, SITE_URL } = c.get("config");
  const body = ALLOW_INDEXING
    ? `User-agent: *\nDisallow: /admin\n${SITE_URL ? `Sitemap: ${SITE_URL}/sitemap.xml\n` : ""}`
    : "User-agent: *\nDisallow: /\n";
  return c.text(body);
});

/** وضع الصيانة: الزوار بيشوفوا صفحة 503، والإدارة و/health شغالين عادي. */
export const maintenanceMode: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path;
  const exempt =
    path === "/health" || path === "/robots.txt" || path === "/admin" || path.startsWith("/admin/");
  if (!c.get("config").MAINTENANCE_MODE || exempt) {
    await next();
    return;
  }
  const locale = localeFromPath(path);
  const m = t(locale);
  c.header("Retry-After", "3600");
  c.header("Cache-Control", "no-store");
  return c.html(
    <CenteredLayout locale={locale} title={m.maintenanceTitle} noindex>
      <div class="rounded-card border border-line bg-surface p-8 text-center">
        <h1 class="mb-3 text-2xl font-bold">{m.maintenanceTitle}</h1>
        <p class="leading-7 text-muted">{m.maintenanceBody}</p>
      </div>
    </CenteredLayout>,
    503,
  );
};
