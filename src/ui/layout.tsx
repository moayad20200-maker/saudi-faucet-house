import type { FC, PropsWithChildren } from "hono/jsx";
import { dir, t } from "../i18n";
import type { Locale } from "../lib/dates";

interface BaseProps {
  locale: Locale;
  title: string;
  noindex: boolean;
  /** الرابط المقابل باللغة التانية (لزرار تبديل اللغة). */
  altHref?: string;
}

const Document: FC<PropsWithChildren<BaseProps & { bodyClass?: string }>> = ({
  locale,
  title,
  noindex,
  children,
  bodyClass = "",
}) => (
  <html lang={locale} dir={dir(locale)}>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
      {noindex ? <meta name="robots" content="noindex, nofollow" /> : null}
      <link
        rel="preload"
        href="/fonts/plex-arabic-arabic-400.woff2"
        as="font"
        type="font/woff2"
        crossorigin=""
      />
      <link rel="stylesheet" href="/assets/app.css" />
    </head>
    <body class={`min-h-screen bg-surface text-ink antialiased ${bodyClass}`}>{children}</body>
  </html>
);

export interface StoreNavItem {
  href: string;
  label: string;
  active?: boolean;
}

/** واجهة المتجر. الـ nav (الأقسام) والبحث اختياريين عشان صفحات زي الصيانة. */
export const StoreLayout: FC<
  PropsWithChildren<
    BaseProps & {
      nav?: readonly StoreNavItem[];
      search?: { action: string; placeholder: string; label: string; query?: string };
      cart?: { href: string; label: string; count: number };
    }
  >
> = (props) => {
  const m = t(props.locale);
  const home = props.locale === "en" ? "/en" : "/";
  return (
    <Document {...props}>
      <a
        href="#main"
        class="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-ink focus:p-2 focus:text-white"
      >
        {props.locale === "ar" ? "انتقل للمحتوى" : "Skip to content"}
      </a>
      <header class="border-b border-line">
        <div class="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <a href={home} class="flex flex-col leading-tight">
            <span class="text-2xl font-bold">{m.storeNameShort}</span>
            <span class="text-[11px] tracking-[3px] text-muted">SAUDI FAUCET HOUSE</span>
          </a>
          {props.search ? (
            <form
              method="get"
              action={props.search.action}
              role="search"
              class="order-last w-full md:order-none md:max-w-md md:flex-1"
            >
              <label for="q" class="sr-only">
                {props.search.label}
              </label>
              <input
                id="q"
                name="q"
                type="search"
                value={props.search.query ?? ""}
                placeholder={props.search.placeholder}
                maxlength={100}
                class="min-h-11 w-full rounded-pill border border-line-strong bg-surface-2 px-5 text-sm outline-none focus:border-ink"
              />
            </form>
          ) : null}
          <div class="flex items-center gap-2">
            {props.cart ? (
              <a
                href={props.cart.href}
                class="rounded-pill border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-surface-2"
                data-testid="cart-link"
              >
                {props.cart.label}
                {props.cart.count > 0 ? (
                  <span class="ms-2 rounded-pill bg-ink px-2 text-xs text-white">
                    {String(props.cart.count)}
                  </span>
                ) : null}
              </a>
            ) : null}
            {props.altHref ? (
              <a
                href={props.altHref}
                class="rounded-pill border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-surface-2"
                lang={props.locale === "ar" ? "en" : "ar"}
              >
                {m.switchLanguage}
              </a>
            ) : null}
          </div>
        </div>
        {props.nav?.length ? (
          <nav
            aria-label={props.locale === "ar" ? "الأقسام" : "Categories"}
            class="mx-auto max-w-6xl px-6"
          >
            <ul class="-mb-px flex gap-6 overflow-x-auto text-sm whitespace-nowrap">
              {props.nav.map((item) => (
                <li>
                  <a
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    class={`inline-block border-b-2 py-3 ${item.active ? "border-ink font-semibold" : "border-transparent text-ink-soft hover:text-ink"}`}
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
      </header>
      <main id="main">{props.children}</main>
      <footer class="mt-16 border-t border-line">
        <div class="mx-auto max-w-6xl px-6 py-8 text-sm text-muted">© {m.storeName}</div>
      </footer>
    </Document>
  );
};

/** صفحة بسيطة في النص (دخول الإدارة، الأخطاء، الصيانة). */
export const CenteredLayout: FC<PropsWithChildren<BaseProps>> = (props) => (
  <Document {...props} bodyClass="bg-surface-2">
    <main id="main" class="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      {props.children}
    </main>
  </Document>
);

export interface AdminNavItem {
  href: string;
  label: string;
  active: boolean;
}

/** لوحة التحكم. */
export const AdminLayout: FC<
  PropsWithChildren<
    BaseProps & { nav: readonly AdminNavItem[]; userName: string; roleLabel: string }
  >
> = (props) => {
  const m = t(props.locale);
  return (
    <Document {...props} bodyClass="bg-surface-2">
      <header class="border-b border-line bg-surface">
        <div class="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div class="flex items-center gap-3">
            <span class="text-lg font-bold">{m.storeNameShort}</span>
            <span class="rounded-pill bg-surface-3 px-3 py-1 text-xs font-semibold">
              {m.adminTitle}
            </span>
          </div>
          <div class="flex items-center gap-3 text-sm">
            <span>
              {props.userName} · <span class="text-muted">{props.roleLabel}</span>
            </span>
            <form method="post" action="/admin/logout">
              <button
                type="submit"
                class="rounded-pill border border-line-strong px-4 py-2 font-semibold hover:bg-surface-2"
              >
                {m.logout}
              </button>
            </form>
          </div>
        </div>
        <nav aria-label={m.adminTitle} class="mx-auto max-w-7xl px-6">
          <ul class="flex flex-wrap gap-1">
            {props.nav.map((item) => (
              <li>
                <a
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  class={`inline-block border-b-2 px-3 py-3 text-sm font-semibold ${item.active ? "border-ink" : "border-transparent text-muted hover:text-ink"}`}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" class="mx-auto max-w-7xl px-6 py-8">
        {props.children}
      </main>
    </Document>
  );
};
