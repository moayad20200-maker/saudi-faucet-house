import { Hono } from "hono";
import type { Context } from "hono";
import { t } from "../../i18n";
import type { Locale } from "../../lib/dates";
import { StoreLayout } from "../../ui/layout";
import type { AppEnv } from "../../types";

/** واجهة المتجر. في المرحلة 1أ: صفحة "قيد الإنشاء" بس، والكتالوج في 1ب. */
export const storefrontRoutes = new Hono<AppEnv>();

function comingSoon(c: Context<AppEnv>, locale: Locale) {
  const m = t(locale);
  return c.html(
    <StoreLayout
      locale={locale}
      title={m.storeName}
      noindex={!c.get("config").ALLOW_INDEXING}
      altHref={locale === "ar" ? "/en" : "/"}
    >
      <section class="mx-auto flex max-w-3xl flex-col items-center gap-6 px-6 py-24 text-center">
        <span class="rounded-pill bg-surface-2 px-4 py-1 text-sm font-semibold text-ink-soft">
          {m.comingSoonTitle}
        </span>
        <h1 class="text-4xl font-bold leading-tight md:text-5xl">{m.storeName}</h1>
        <p class="max-w-xl text-lg leading-8 text-muted">{m.comingSoonBody}</p>
      </section>
    </StoreLayout>,
  );
}

storefrontRoutes.get("/", (c) => comingSoon(c, "ar"));
storefrontRoutes.get("/en", (c) => comingSoon(c, "en"));
