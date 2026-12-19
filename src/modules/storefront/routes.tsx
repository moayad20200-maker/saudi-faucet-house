/**
 * واجهة المتجر (عربي على "/"، إنجليزي على "/en"): الرئيسية، القسم بفلاتر في الرابط، كل المنتجات،
 * صفحة المنتج، والبحث. من غير JS: الفلاتر فورم GET عادي، فالرابط بيتشارك ويتحفظ.
 */
import { Hono, type Context } from "hono";
import type { Child } from "hono/jsx";
import { drizzle } from "drizzle-orm/d1";
import { FINISHES, type Finish } from "../../db/catalog";
import { t } from "../../i18n";
import type { Locale } from "../../lib/dates";
import { formatAmount, halalas, parseRiyals } from "../../lib/money";
import { Alert, Badge, Price } from "../../ui/components";
import { StoreLayout } from "../../ui/layout";
import type { AppEnv } from "../../types";
import { cm } from "../catalog/messages";
import { km } from "../checkout/messages";
import { cartCountFromCookie } from "../checkout/cart-cookie";
import {
  descendantIds,
  findBySlug,
  getProductPage,
  listCategories,
  listFacets,
  listProducts,
  logSearch,
  searchProducts,
  SORTS,
  type Category,
  type ListedProduct,
  type ListFilters,
  type Sort,
} from "../catalog/service";

export const storefrontRoutes = new Hono<AppEnv>();

const prefixOf = (locale: Locale) => (locale === "en" ? "/en" : "");
const nameOf = (locale: Locale, x: { nameAr: string; nameEn: string }) =>
  locale === "en" ? x.nameEn : x.nameAr;
const slugOf = (locale: Locale, x: { slugAr: string; slugEn: string }) =>
  locale === "en" ? x.slugEn : x.slugAr;
const otherLocale = (locale: Locale): Locale => (locale === "en" ? "ar" : "en");

/** أقصى عدد قيم فلتر في الرابط (مواصفات أو براندات). */
const MAX_FILTER_VALUES = 20;
export async function shell(
  c: Context<AppEnv>,
  locale: Locale,
  opts: { title: string; altHref: string; cats: Category[]; activeCat?: string; query?: string },
  content: Child,
  status: 200 | 404 | 422 | 429 = 200,
) {
  const m = t(locale);
  const k = cm(locale);
  const prefix = prefixOf(locale);
  const top = opts.cats.filter((x) => x.parentId === null);
  const kk = km(locale);
  const cartItemsCount = await cartCountFromCookie(c);
  return c.html(
    <StoreLayout
      cart={{ href: `${prefix}/cart`, label: kk.cart, count: cartItemsCount }}
      locale={locale}
      title={`${opts.title} · ${m.storeName}`}
      noindex={!c.get("config").ALLOW_INDEXING}
      altHref={opts.altHref}
      search={{
        action: `${prefix}/search`,
        placeholder: k.searchPlaceholder,
        label: k.search,
        ...(opts.query !== undefined ? { query: opts.query } : {}),
      }}
      nav={[
        { href: `${prefix}/products`, label: k.allProducts, active: opts.activeCat === "*" },
        ...top.map((x) => ({
          href: `${prefix}/c/${encodeURIComponent(slugOf(locale, x))}`,
          label: nameOf(locale, x),
          active: opts.activeCat === x.id,
        })),
      ]}
    >
      {content}
    </StoreLayout>,
    status,
  );
}

// ───────────────────────── مكوّنات ─────────────────────────

const money = (h: number) => formatAmount(halalas(h));

/** مكان الصورة لحد ما رفع الصور يشتغل (R2 محتاج موافقة على التكلفة). */
const ImagePlaceholder = ({ label }: { label: string }) => (
  <div class="flex aspect-square items-center justify-center rounded-card bg-surface-2 text-muted">
    <svg
      viewBox="0 0 64 64"
      class="h-1/3 w-1/3"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
    >
      <path
        d="M20 54h24M32 54V30M32 30c0-12 8-18 16-18s10 6 10 10M26 30h12"
        stroke-linecap="round"
      />
    </svg>
    <span class="sr-only">{label}</span>
  </div>
);

const ProductCard = ({ item, locale }: { item: ListedProduct; locale: Locale }) => {
  const k = cm(locale);
  const p = item.product;
  const href = `${prefixOf(locale)}/p/${encodeURIComponent(slugOf(locale, p))}`;
  return (
    <li class="group">
      <a href={href} class="flex flex-col gap-3">
        <div class="relative">
          <ImagePlaceholder label={nameOf(locale, p)} />
          <div class="absolute start-3 top-3 flex gap-2">
            {p.maxDiscountBp >= 100 ? (
              <Badge tone="warning">{k.save(p.maxDiscountBp)}</Badge>
            ) : null}
            {!p.inStock ? <Badge>{k.outOfStock}</Badge> : null}
          </div>
        </div>
        <div class="flex flex-col gap-1 px-1">
          {item.brand ? <span class="text-xs text-muted">{nameOf(locale, item.brand)}</span> : null}
          <span class="font-semibold leading-6 group-hover:underline">{nameOf(locale, p)}</span>
          {p.minPriceHalalas !== null ? (
            <span class="text-sm">
              <Price amount={money(p.minPriceHalalas)} currency={k.currency} />{" "}
              <span class="text-xs text-muted">{k.vatIncluded}</span>
            </span>
          ) : null}
        </div>
      </a>
    </li>
  );
};

const ProductGrid = ({ items, locale }: { items: readonly ListedProduct[]; locale: Locale }) => (
  <ul class="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">
    {items.map((item) => (
      <ProductCard item={item} locale={locale} />
    ))}
  </ul>
);

function Pagination(props: { locale: Locale; page: number; pages: number; url: URL }) {
  if (props.pages <= 1) return null;
  const k = cm(props.locale);
  const link = (p: number) => {
    const u = new URL(props.url);
    if (p === 1) u.searchParams.delete("page");
    else u.searchParams.set("page", String(p));
    return `${u.pathname}${u.search}`;
  };
  return (
    <nav
      class="mt-10 flex items-center justify-center gap-4 text-sm"
      aria-label={k.pageOf(props.page, props.pages)}
    >
      {props.page > 1 ? (
        <a
          class="rounded-pill border border-line-strong px-4 py-2"
          href={link(props.page - 1)}
          rel="prev"
        >
          {k.prev}
        </a>
      ) : null}
      <span class="text-muted">{k.pageOf(props.page, props.pages)}</span>
      {props.page < props.pages ? (
        <a
          class="rounded-pill border border-line-strong px-4 py-2"
          href={link(props.page + 1)}
          rel="next"
        >
          {k.next}
        </a>
      ) : null}
    </nav>
  );
}

// ───────────────────────── الفلاتر من الرابط ─────────────────────────

function readFilters(
  url: URL,
  brandsBySlug: (slug: string) => string | undefined,
): ListFilters & { raw: URLSearchParams } {
  const q = url.searchParams;
  const riyalParam = (key: string) => {
    const v = q.get(key);
    if (!v) return undefined;
    try {
      return parseRiyals(v);
    } catch {
      return undefined;
    }
  };
  const sort = q.get("sort");
  // حد أقصى لقيم الفلاتر: D1 بيرفض أكتر من 100 parameter، والرابط ممكن يكون متلاعب فيه.
  const specs: Record<string, string[]> = {};
  let specValues = 0;
  for (const [key, value] of q) {
    if (!key.startsWith("spec_") || !value || value.length > 60 || specValues >= MAX_FILTER_VALUES)
      continue;
    const list = (specs[key.slice(5, 45)] ??= []);
    if (!list.includes(value)) {
      list.push(value);
      specValues++;
    }
  }
  const brandIds = [...new Set(q.getAll("brand").slice(0, MAX_FILTER_VALUES))]
    .map(brandsBySlug)
    .filter((x): x is string => x !== undefined);
  const finishes = [...new Set(q.getAll("finish"))].filter((f): f is Finish =>
    (FINISHES as readonly string[]).includes(f),
  );
  const priceMin = riyalParam("min");
  const priceMax = riyalParam("max");
  const page = Number(q.get("page") ?? "1");
  return {
    raw: q,
    ...(brandIds.length ? { brandIds } : {}),
    ...(finishes.length ? { finishes } : {}),
    ...(priceMin !== undefined ? { priceMin } : {}),
    ...(priceMax !== undefined ? { priceMax } : {}),
    ...(q.get("stock") === "1" ? { inStock: true } : {}),
    ...(Object.keys(specs).length ? { specs } : {}),
    ...(sort && (SORTS as readonly string[]).includes(sort) ? { sort: sort as Sort } : {}),
    page: Number.isSafeInteger(page) && page > 0 && page < 1000 ? page : 1,
  };
}

type Facets = Awaited<ReturnType<typeof listFacets>>;

const check = (raw: URLSearchParams, key: string, value: string) => raw.getAll(key).includes(value);

const FilterPanel = (p: {
  locale: Locale;
  facets: Facets;
  raw: URLSearchParams;
  action: string;
}) => {
  const k = cm(p.locale);
  const group = (title: string, children: Child) => (
    <fieldset class="flex flex-col gap-2 border-b border-line pb-5">
      <legend class="mb-2 font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
  const box = (name: string, value: string, label: string) => (
    <label class="inline-flex min-h-10 cursor-pointer items-center gap-3 text-sm">
      <input
        type="checkbox"
        name={name}
        value={value}
        checked={check(p.raw, name, value)}
        class="size-5 accent-ink"
      />
      {label}
    </label>
  );
  return (
    <form method="get" action={p.action} class="flex flex-col gap-5">
      {p.raw.get("sort") ? (
        <input type="hidden" name="sort" value={p.raw.get("sort") ?? ""} />
      ) : null}
      {p.facets.brands.length > 0
        ? group(
            k.brand,
            p.facets.brands.map((b) => box("brand", slugOf(p.locale, b), nameOf(p.locale, b))),
          )
        : null}
      {p.facets.finishes.length > 0
        ? group(
            k.finish,
            p.facets.finishes.map((f) => box("finish", f, k.finishes[f])),
          )
        : null}
      {p.facets.specs.map((s) =>
        group(
          nameOf(p.locale, s.attr),
          s.values.map((v) => box(`spec_${s.attr.key}`, v.key, p.locale === "en" ? v.en : v.ar)),
        ),
      )}
      {group(
        `${k.price} (${k.currency})`,
        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1 text-sm">
            {k.priceFrom}
            <input
              name="min"
              inputmode="decimal"
              value={p.raw.get("min") ?? ""}
              placeholder={p.facets.priceMin !== null ? money(p.facets.priceMin) : ""}
              class="min-h-11 rounded-xl border border-line-strong px-3"
            />
          </label>
          <label class="flex flex-col gap-1 text-sm">
            {k.priceTo}
            <input
              name="max"
              inputmode="decimal"
              value={p.raw.get("max") ?? ""}
              placeholder={p.facets.priceMax !== null ? money(p.facets.priceMax) : ""}
              class="min-h-11 rounded-xl border border-line-strong px-3"
            />
          </label>
        </div>,
      )}
      {group(k.availability, box("stock", "1", k.onlyInStock))}
      <div class="flex items-center gap-3">
        <button
          type="submit"
          class="min-h-11 rounded-pill bg-ink px-6 text-sm font-semibold text-white"
        >
          {k.applyFilters}
        </button>
        <a href={p.action} class="text-sm underline">
          {k.clearFilters}
        </a>
      </div>
    </form>
  );
};

const SortForm = (p: {
  locale: Locale;
  raw: URLSearchParams;
  action: string;
  current: Sort | undefined;
  relevance?: boolean;
}) => {
  const k = cm(p.locale);
  const keep = [...p.raw.entries()].filter(([key]) => key !== "sort" && key !== "page");
  return (
    <form method="get" action={p.action} class="flex items-center gap-2 text-sm">
      {keep.map(([key, value]) => (
        <input type="hidden" name={key} value={value} />
      ))}
      <label for="sort">{k.sortBy}</label>
      <select
        id="sort"
        name="sort"
        class="min-h-10 rounded-xl border border-line-strong bg-surface px-3"
      >
        {p.relevance ? (
          <option value="">{p.locale === "en" ? "Relevance" : "الأنسب"}</option>
        ) : null}
        {SORTS.map((s) => (
          <option value={s} selected={s === p.current}>
            {k.sorts[s]}
          </option>
        ))}
      </select>
      <button type="submit" class="min-h-10 rounded-pill border border-line-strong px-4">
        {k.applyFilters}
      </button>
    </form>
  );
};

/** شغل بعد الرد (waitUntil)، ولو مفيش ExecutionContext (الاختبارات) بيستنى عادي. */
async function inBackground(c: Context<AppEnv>, work: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
}

// ───────────────────────── الصفحات ─────────────────────────

function register(locale: Locale) {
  const prefix = prefixOf(locale);
  const k = cm(locale);
  const other = otherLocale(locale);

  storefrontRoutes.get(prefix || "/", async (c) => {
    const db = drizzle(c.env.DB);
    const [cats, newest] = await Promise.all([
      listCategories(db),
      listProducts(db, { sort: "newest" }),
    ]);
    const top = cats.filter((x) => x.parentId === null);
    const m = t(locale);
    return shell(
      c,
      locale,
      { title: m.storeName, altHref: prefixOf(other) || "/", cats },
      <div class="mx-auto max-w-6xl px-6">
        <section class="py-12 md:py-16">
          <h1 class="max-w-2xl text-3xl font-bold leading-tight md:text-5xl">{m.storeName}</h1>
          <p class="mt-4 max-w-xl text-lg leading-8 text-muted">{m.comingSoonBody}</p>
        </section>
        {top.length > 0 ? (
          <section class="mb-14">
            <h2 class="mb-5 text-xl font-bold">{k.categories}</h2>
            <ul class="grid grid-cols-2 gap-4 md:grid-cols-4">
              {top.map((x) => (
                <li>
                  <a
                    href={`${prefix}/c/${encodeURIComponent(slugOf(locale, x))}`}
                    class="flex min-h-28 items-end rounded-card bg-surface-2 p-5 font-semibold hover:bg-surface-3"
                  >
                    {nameOf(locale, x)}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section>
          <div class="mb-5 flex items-baseline justify-between">
            <h2 class="text-xl font-bold">{k.newest}</h2>
            {newest.total > 0 ? (
              <a class="text-sm underline" href={`${prefix}/products`}>
                {k.allProducts}
              </a>
            ) : null}
          </div>
          {newest.items.length ? (
            <ProductGrid items={newest.items.slice(0, 8)} locale={locale} />
          ) : (
            <Alert>{k.emptyStore}</Alert>
          )}
        </section>
      </div>,
    );
  });

  async function listingPage(c: Context<AppEnv>, category: Category | null, cats: Category[]) {
    const db = drizzle(c.env.DB);
    const url = new URL(c.req.url);
    const facets = await listFacets(db, category ? descendantIds(cats, category.id) : undefined);
    const filters = readFilters(
      url,
      (slug) => facets.brands.find((b) => b.slugAr === slug || b.slugEn === slug)?.id,
    );
    const { raw, ...f } = filters;
    const res = await listProducts(db, {
      ...f,
      ...(category ? { categoryIds: descendantIds(cats, category.id) } : {}),
    });
    const action = url.pathname;
    const title = category ? nameOf(locale, category) : k.allProducts;
    const altPath = category
      ? `${prefixOf(other)}/c/${encodeURIComponent(slugOf(other, category))}`
      : `${prefixOf(other)}/products`;
    const subs = category ? cats.filter((x) => x.parentId === category.id) : [];
    return shell(
      c,
      locale,
      {
        title,
        altHref: `${altPath}${url.search}`,
        cats,
        activeCat: category?.parentId ?? category?.id ?? "*",
      },
      <div class="mx-auto max-w-6xl px-6 py-8">
        <nav aria-label="breadcrumb" class="mb-4 text-sm text-muted">
          <a href={prefix || "/"} class="hover:underline">
            {k.home}
          </a>
          {category?.parentId
            ? (() => {
                const parent = cats.find((x) => x.id === category.parentId);
                return parent ? (
                  <>
                    {" / "}
                    <a
                      href={`${prefix}/c/${encodeURIComponent(slugOf(locale, parent))}`}
                      class="hover:underline"
                    >
                      {nameOf(locale, parent)}
                    </a>
                  </>
                ) : null;
              })()
            : null}
          {" / "}
          <span aria-current="page">{title}</span>
        </nav>
        <h1 class="mb-2 text-3xl font-bold">{title}</h1>
        {category && (locale === "en" ? category.descriptionEn : category.descriptionAr) ? (
          <p class="mb-4 max-w-2xl text-muted">
            {locale === "en" ? category.descriptionEn : category.descriptionAr}
          </p>
        ) : null}
        {subs.length ? (
          <ul class="mb-6 flex flex-wrap gap-2">
            {subs.map((s) => (
              <li>
                <a
                  class="inline-block rounded-pill border border-line-strong px-4 py-2 text-sm hover:bg-surface-2"
                  href={`${prefix}/c/${encodeURIComponent(slugOf(locale, s))}`}
                >
                  {nameOf(locale, s)}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        <div class="grid gap-8 md:grid-cols-[16rem_1fr]">
          <aside>
            <details class="md:hidden">
              <summary class="mb-4 cursor-pointer rounded-pill border border-line-strong px-4 py-2 text-sm font-semibold">
                {k.filters}
              </summary>
              <FilterPanel locale={locale} facets={facets} raw={raw} action={action} />
            </details>
            <div class="hidden md:block">
              <FilterPanel locale={locale} facets={facets} raw={raw} action={action} />
            </div>
          </aside>
          <section>
            <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
              <p class="text-sm text-muted" role="status">
                {k.results(res.total)}
              </p>
              <SortForm locale={locale} raw={raw} action={action} current={f.sort} />
            </div>
            {res.items.length ? (
              <ProductGrid items={res.items} locale={locale} />
            ) : (
              <Alert>{k.noResults}</Alert>
            )}
            <Pagination locale={locale} page={res.page} pages={res.pages} url={url} />
          </section>
        </div>
      </div>,
    );
  }

  storefrontRoutes.get(`${prefix}/products`, async (c) => {
    const cats = await listCategories(drizzle(c.env.DB));
    return listingPage(c, null, cats);
  });

  storefrontRoutes.get(`${prefix}/c/:slug`, async (c) => {
    const cats = await listCategories(drizzle(c.env.DB));
    const slug = c.req.param("slug");
    const category = findBySlug(cats, slug);
    if (!category) return c.notFound();
    // الرابط بلغة تانية (عربي على /en مثلاً) بيتحوّل للرابط الصح.
    if (slug !== slugOf(locale, category)) {
      return c.redirect(
        `${prefix}/c/${encodeURIComponent(slugOf(locale, category))}${new URL(c.req.url).search}`,
        301,
      );
    }
    return listingPage(c, category, cats);
  });

  storefrontRoutes.get(`${prefix}/p/:slug`, async (c) => {
    const db = drizzle(c.env.DB);
    const slug = c.req.param("slug");
    const [data, cats] = await Promise.all([getProductPage(db, slug), listCategories(db)]);
    if (!data) return c.notFound();
    const p = data.product;
    if (slug !== slugOf(locale, p)) {
      return c.redirect(
        `${prefix}/p/${encodeURIComponent(slugOf(locale, p))}${new URL(c.req.url).search}`,
        301,
      );
    }
    const url = new URL(c.req.url);
    const wanted = url.searchParams.get("v");
    const selected =
      data.variants.find((v) => v.sku === wanted) ??
      data.variants.find((v) => v.stockQty - v.reservedQty > 0) ??
      data.variants[0];
    const available = selected ? selected.stockQty - selected.reservedQty : 0;
    const kk = km(locale);
    const description = locale === "en" ? p.descriptionEn : p.descriptionAr;
    const inBox = locale === "en" ? p.inTheBoxEn : p.inTheBoxAr;
    const relatedGroups = new Map<string, ListedProduct[]>();
    for (const r of data.related)
      relatedGroups.set(r.type, [...(relatedGroups.get(r.type) ?? []), r.item]);
    return shell(
      c,
      locale,
      {
        title: (locale === "en" ? p.metaTitleEn : p.metaTitleAr) ?? nameOf(locale, p),
        altHref: `${prefixOf(other)}/p/${encodeURIComponent(slugOf(other, p))}${url.search}`,
        cats,
        ...(data.category ? { activeCat: data.category.parentId ?? data.category.id } : {}),
      },
      <div class="mx-auto max-w-6xl px-6 py-8">
        <nav aria-label="breadcrumb" class="mb-6 text-sm text-muted">
          <a href={prefix || "/"} class="hover:underline">
            {k.home}
          </a>
          {data.category ? (
            <>
              {" / "}
              <a
                href={`${prefix}/c/${encodeURIComponent(slugOf(locale, data.category))}`}
                class="hover:underline"
              >
                {nameOf(locale, data.category)}
              </a>
            </>
          ) : null}
        </nav>
        <div class="grid gap-10 md:grid-cols-2">
          <ImagePlaceholder label={nameOf(locale, p)} />
          <div class="flex flex-col gap-5">
            <div>
              {data.brand ? <p class="text-sm text-muted">{nameOf(locale, data.brand)}</p> : null}
              <h1 class="mt-1 text-2xl font-bold leading-snug md:text-3xl">{nameOf(locale, p)}</h1>
              <p class="mt-2 text-sm text-muted">
                {k.model}: <span dir="ltr">{p.modelCode}</span>
                {selected ? (
                  <>
                    {" · "}
                    {k.sku}: <span dir="ltr">{selected.sku}</span>
                  </>
                ) : null}
              </p>
            </div>
            {selected ? (
              <div class="flex flex-wrap items-baseline gap-3">
                <span class="text-2xl">
                  <Price amount={money(selected.priceHalalas)} currency={k.currency} />
                </span>
                {selected.compareAtHalalas ? (
                  <s class="text-muted" dir="ltr">
                    {money(selected.compareAtHalalas)}
                  </s>
                ) : null}
                <span class="text-sm text-muted">{k.vatIncluded}</span>
              </div>
            ) : null}
            {data.variants.length > 1 ? (
              <div>
                <p class="mb-2 text-sm font-semibold">{k.chooseFinish}</p>
                <ul class="flex flex-wrap gap-2">
                  {data.variants.map((v) => (
                    <li>
                      <a
                        href={`?v=${encodeURIComponent(v.sku)}`}
                        aria-current={v.id === selected?.id ? "true" : undefined}
                        class={`inline-block rounded-pill border px-4 py-2 text-sm ${v.id === selected?.id ? "border-ink bg-ink text-white" : "border-line-strong hover:bg-surface-2"}`}
                      >
                        {v.finish ? k.finishes[v.finish] : (v.size ?? v.sku)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p class="text-sm font-semibold" role="status">
              {available <= 0 ? (
                <span class="text-danger">{k.outOfStock}</span>
              ) : selected && available <= selected.lowStockThreshold ? (
                <span class="text-warning">{k.lowStock(available)}</span>
              ) : (
                <span class="text-success">{k.inStock}</span>
              )}
            </p>
            {selected && available > 0 ? (
              <form method="post" action={`${prefix}/cart/add`} class="flex flex-wrap gap-3">
                <input type="hidden" name="variantId" value={selected.id} />
                <label class="sr-only" for="qty">
                  {kk.qty}
                </label>
                <select
                  id="qty"
                  name="qty"
                  class="min-h-12 rounded-pill border border-line-strong bg-surface px-4"
                >
                  {Array.from({ length: Math.min(available, 10) }, (_, i) => (
                    <option value={String(i + 1)}>{String(i + 1)}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  class="min-h-12 flex-1 rounded-pill bg-ink px-6 font-semibold text-white hover:bg-ink-soft"
                >
                  {kk.addToCart}
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled
                class="min-h-12 cursor-not-allowed rounded-pill bg-ink px-6 font-semibold text-white opacity-50"
              >
                {kk.unavailable}
              </button>
            )}
            <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              {p.warrantyMonths ? (
                <>
                  <dt class="text-muted">{k.warranty}</dt>
                  <dd>{k.warrantyMonths(p.warrantyMonths)}</dd>
                </>
              ) : null}
              {p.countryOfOrigin ? (
                <>
                  <dt class="text-muted">{k.origin}</dt>
                  <dd>{p.countryOfOrigin}</dd>
                </>
              ) : null}
            </dl>
          </div>
        </div>
        <div class="mt-12 grid gap-10 md:grid-cols-2">
          {description ? (
            <section>
              <h2 class="mb-3 text-xl font-bold">{k.description}</h2>
              <p class="whitespace-pre-line leading-8 text-ink-soft">{description}</p>
            </section>
          ) : null}
          {data.specs.length ? (
            <section>
              <h2 class="mb-3 text-xl font-bold">{k.specs}</h2>
              <table class="w-full text-sm">
                <tbody>
                  {data.specs.map((s) => (
                    <tr class="border-b border-line">
                      <th scope="row" class="py-3 text-start font-normal text-muted">
                        {nameOf(locale, s.attr)}
                      </th>
                      <td class="py-3">
                        {locale === "en" ? s.valueEn : s.valueAr}
                        {s.attr.unit && s.valueNum !== null ? ` ${s.attr.unit}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          {inBox ? (
            <section>
              <h2 class="mb-3 text-xl font-bold">{k.inTheBox}</h2>
              <p class="whitespace-pre-line leading-8 text-ink-soft">{inBox}</p>
            </section>
          ) : null}
        </div>
        {[...relatedGroups.entries()].map(([type, items]) => (
          <section class="mt-14">
            <h2 class="mb-5 text-xl font-bold">{k.relations[type] ?? type}</h2>
            <ProductGrid items={items} locale={locale} />
          </section>
        ))}
      </div>,
    );
  });

  storefrontRoutes.get(`${prefix}/search`, async (c) => {
    const db = drizzle(c.env.DB);
    const url = new URL(c.req.url);
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
    const sortParam = url.searchParams.get("sort");
    const sort =
      sortParam && (SORTS as readonly string[]).includes(sortParam)
        ? (sortParam as Sort)
        : undefined;
    const pageNum = Math.min(999, Math.max(1, Number(url.searchParams.get("page")) || 1));
    const cats = await listCategories(db);
    const res = q
      ? await searchProducts(db, q, sort, pageNum)
      : { items: [], total: 0, page: 1, pages: 1 };
    // سجل البحث: أول صفحة بس ومن غير ترتيب (يعني عند إرسال البحث)، عشان حصة الكتابة.
    if (q && pageNum === 1 && !sort) {
      // حد لكل IP عشان سكربت ما يخلّصش حصة الكتابة اليومية في D1 (مراجعة 1ب #3).
      const { success } = await c.env.SEARCH_LIMITER.limit({ key: `search:${c.get("ipHash")}` });
      if (success) await inBackground(c, logSearch(db, q, res.total, locale));
    }
    return shell(
      c,
      locale,
      {
        title: q ? k.searchResultsFor(q) : k.search,
        altHref: `${prefixOf(other)}/search${url.search}`,
        cats,
        query: q,
      },
      <div class="mx-auto max-w-6xl px-6 py-8">
        <h1 class="mb-2 text-2xl font-bold">{q ? k.searchResultsFor(q) : k.search}</h1>
        {q ? (
          <>
            <div class="mb-6 flex flex-wrap items-center justify-between gap-3">
              <p class="text-sm text-muted" role="status">
                {k.results(res.total)}
              </p>
              <SortForm
                locale={locale}
                raw={url.searchParams}
                action={url.pathname}
                current={sort}
                relevance
              />
            </div>
            {res.items.length ? (
              <ProductGrid items={res.items} locale={locale} />
            ) : (
              <Alert>{k.noResults}</Alert>
            )}
            <Pagination locale={locale} page={res.page} pages={res.pages} url={url} />
          </>
        ) : null}
      </div>,
    );
  });
}

register("ar");
register("en");
