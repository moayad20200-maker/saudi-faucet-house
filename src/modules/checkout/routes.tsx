/**
 * صفحات العميل للشراء (عربي "/"، إنجليزي "/en"): السلة، وإتمام الطلب (دفع عند الاستلام)،
 * وصفحة التأكيد، والتتبع، والفاتورة، والشروط. كلها شغالة من غير JavaScript (فورمات عادية).
 */
import { Hono, type Context } from "hono";
import type { Child } from "hono/jsx";
import { z } from "zod";
import type { Locale } from "../../lib/dates";
import { formatGregorianDate } from "../../lib/dates";
import { formatAmount, halalas } from "../../lib/money";
import { normalizeSaudiMobile } from "../../lib/phone";
import { hmacHex, randomToken } from "../../lib/crypto";
import { turnstileMode, verifyTurnstile } from "../../lib/security/turnstile";
import { Alert, Field, Price } from "../../ui/components";
import type { AppEnv } from "../../types";
import { refreshProducts, listCategories } from "../catalog/service";
import { cm } from "../catalog/messages";
import { invoiceForOrder } from "../invoicing/service";
import { InvoiceView } from "../invoicing/view";
import { channelsFromEnv, processOutbox } from "../notifications/service";
import { getSettings } from "../settings/service";
import { shell } from "../storefront/routes";
import { currentCartId, dbOf, ensureCartId } from "./cart-cookie";
import { km } from "./messages";
import {
  addToCart,
  cartLines,
  checkoutReference,
  findCoupon,
  findOrderForTracking,
  findOrderWithToken,
  orderNumberForIdempotency,
  orderDetails,
  placeOrder,
  quoteFor,
  setCartQty,
  type CartLine,
  type CheckoutReference,
  type FoundCoupon,
} from "./service";
import type { Quote } from "./pricing";

export const checkoutRoutes = new Hono<AppEnv>();

const money = (h: number) => formatAmount(halalas(h));
const prefixOf = (locale: Locale) => (locale === "en" ? "/en" : "");
const nameOf = (locale: Locale, x: { nameAr: string; nameEn: string }) =>
  locale === "en" ? x.nameEn : x.nameAr;

/** شغل بعد الرد (waitUntil)، ولو مفيش ExecutionContext (الاختبارات) بيستنى عادي. */
async function inBackground(c: Context<AppEnv>, work: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    await work;
  }
}

async function page(
  c: Context<AppEnv>,
  locale: Locale,
  title: string,
  altHref: string,
  content: Child,
  status: 200 | 404 | 422 | 429 = 200,
) {
  c.header("Cache-Control", "no-store");
  const cats = await listCategories(dbOf(c));
  return shell(c, locale, { title, altHref, cats }, content, status);
}

// ───────────────────────── مكوّنات ─────────────────────────

const Totals = ({
  q,
  locale,
  shippingKnown,
}: {
  q: Quote;
  locale: Locale;
  shippingKnown: boolean;
}) => {
  const k = km(locale);
  const cur = cm(locale).currency;
  return (
    <dl class="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm" data-testid="totals">
      <dt class="text-muted">{k.subtotal}</dt>
      <dd dir="ltr">{money(q.subtotal)}</dd>
      {q.discount > 0 ? (
        <>
          <dt class="text-muted">{k.discount}</dt>
          <dd dir="ltr" class="text-success">
            -{money(q.discount)}
          </dd>
        </>
      ) : null}
      <dt class="text-muted">{k.shipping}</dt>
      <dd dir={shippingKnown && q.shipping > 0 ? "ltr" : undefined}>
        {!shippingKnown ? (
          <span class="text-muted">{k.shippingAtCheckout}</span>
        ) : q.shipping === 0 ? (
          k.shippingFree
        ) : (
          money(q.shipping)
        )}
      </dd>
      {q.codFee > 0 ? (
        <>
          <dt class="text-muted">{k.codFee}</dt>
          <dd dir="ltr">{money(q.codFee)}</dd>
        </>
      ) : null}
      <dt class="border-t border-line pt-3 text-base font-bold">{k.total}</dt>
      <dd class="border-t border-line pt-3 text-base">
        <Price amount={money(q.total)} currency={cur} />
      </dd>
      <dd class="col-span-2 text-xs text-muted">{k.vatNote(money(q.vat))}</dd>
    </dl>
  );
};

const FreeShippingBar = ({ q, locale }: { q: Quote; locale: Locale }) => {
  const k = km(locale);
  if (q.toFreeShipping === null && !q.freeShipping) return null;
  return (
    <p class="rounded-2xl bg-surface-2 px-4 py-3 text-sm" role="status">
      {q.freeShipping ? k.freeShippingReached : k.toFreeShipping(money(q.toFreeShipping ?? 0))}
    </p>
  );
};

const CitySelect = ({
  locale,
  ref,
  value,
  error,
}: {
  locale: Locale;
  ref: CheckoutReference;
  value: string;
  error?: string | undefined;
}) => {
  const k = km(locale);
  return (
    <div class="flex flex-col gap-2">
      <label for="f-cityId" class="text-sm font-semibold">
        {k.city}
      </label>
      <select
        id="f-cityId"
        name="cityId"
        required
        aria-invalid={error ? "true" : undefined}
        class={`min-h-12 rounded-xl border bg-surface px-4 text-base outline-none focus:border-ink ${error ? "border-danger" : "border-line-strong"}`}
      >
        <option value="">{k.chooseCity}</option>
        {ref.regions.map((r) => (
          <optgroup label={nameOf(locale, r)}>
            {ref.cities
              .filter((c) => c.regionId === r.id)
              .map((c) => (
                <option value={c.id} selected={c.id === value}>
                  {nameOf(locale, c)}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {error ? (
        <p class="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};

const LineRow = ({
  line,
  locale,
  editable,
}: {
  line: CartLine;
  locale: Locale;
  editable: boolean;
}) => {
  const k = km(locale);
  const c = cm(locale);
  const prefix = prefixOf(locale);
  const slug = locale === "en" ? line.slugEn : line.slugAr;
  return (
    <li class="flex flex-wrap items-center gap-4 border-b border-line py-4">
      <div class="min-w-0 flex-1">
        <a href={`${prefix}/p/${encodeURIComponent(slug)}`} class="font-semibold hover:underline">
          {nameOf(locale, line)}
        </a>
        <p class="text-sm text-muted">
          {line.finish
            ? `${(c.finishes as Record<string, string | undefined>)[line.finish] ?? line.finish} · `
            : ""}
          <span dir="ltr">{line.sku}</span>
        </p>
        {line.qty > line.available ? (
          <p class="text-sm text-danger">
            {line.available === 0 ? k.unavailable : c.lowStock(line.available)}
          </p>
        ) : null}
      </div>
      {editable ? (
        <form method="post" action={`${prefix}/cart/update`} class="flex items-center gap-2">
          <input type="hidden" name="variantId" value={line.variantId} />
          <label class="sr-only" for={`qty-${line.variantId}`}>
            {k.qty}
          </label>
          <input
            id={`qty-${line.variantId}`}
            name="qty"
            type="number"
            min="0"
            max="20"
            value={String(line.qty)}
            inputmode="numeric"
            class="min-h-11 w-20 rounded-xl border border-line-strong bg-surface px-3 text-center"
          />
          <button
            type="submit"
            class="min-h-11 rounded-pill border border-line-strong px-4 text-sm"
          >
            {k.update}
          </button>
          <button
            type="submit"
            name="qty"
            value="0"
            class="min-h-11 px-2 text-sm text-danger underline"
          >
            {k.remove}
          </button>
        </form>
      ) : (
        <span class="text-sm text-muted">× {String(line.qty)}</span>
      )}
      <span class="w-28 text-end font-semibold" dir="ltr">
        {money(line.unitPrice * line.qty)}
      </span>
    </li>
  );
};

// ───────────────────────── الفورم ─────────────────────────

const text = (max: number) =>
  z.preprocess((v: unknown) => (typeof v === "string" ? v.trim() : ""), z.string().max(max));

const checkoutSchema = z.object({
  name: text(100),
  phone: text(30),
  email: text(120),
  cityId: text(40),
  district: text(80),
  street: text(120),
  buildingNo: text(10),
  postalCode: text(10),
  additionalNo: text(10),
  note: text(500),
  coupon: text(40),
  terms: text(5),
  idem: text(64),
  action: text(10),
  "cf-turnstile-response": text(2048),
});

type CheckoutForm = z.infer<typeof checkoutSchema>;
type FieldErrors = Partial<
  Record<"name" | "phone" | "email" | "city" | "address" | "terms", string>
>;

const toAsciiDigits = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

function validate(f: CheckoutForm, locale: Locale) {
  const e = km(locale).errors;
  const errors: FieldErrors = {};
  if (f.name.length < 3) errors.name = e.name;
  const phone = normalizeSaudiMobile(f.phone);
  if (!phone) errors.phone = e.phone;
  if (f.email && !z.email().safeParse(f.email).success) errors.email = e.email;
  if (!f.cityId) errors.city = e.city;
  const postal = toAsciiDigits(f.postalCode);
  const building = toAsciiDigits(f.buildingNo);
  if (!f.district || !f.street || !/^\d{1,6}$/.test(building) || !/^\d{5}$/.test(postal)) {
    errors.address = e.address;
  }
  if (f.terms !== "yes") errors.terms = e.terms;
  return {
    errors,
    phone,
    address: {
      district: f.district,
      street: f.street,
      buildingNo: building,
      postalCode: postal,
      additionalNo: toAsciiDigits(f.additionalNo),
    },
  };
}

// ───────────────────────── الصفحات ─────────────────────────

function register(locale: Locale) {
  const prefix = prefixOf(locale);
  const altPrefix = prefixOf(locale === "en" ? "ar" : "en");
  const k = km(locale);

  checkoutRoutes.post(`${prefix}/cart/add`, async (c) => {
    const body = await c.req.parseBody();
    const variantId = typeof body.variantId === "string" ? body.variantId.slice(0, 64) : "";
    const qty = Math.min(20, Math.max(1, Number(body.qty) || 1));
    // حد لكل IP: كل إضافة بتكتب في D1 (حصة الكتابة المجانية)
    const { success } = await c.env.SEARCH_LIMITER.limit({ key: `cart:${c.get("ipHash")}` });
    if (!success) return c.redirect(`${prefix}/cart?r=limited`, 303);
    // السلة بتتعمل بس بعد ما المنتج يطلع موجود ومتاح
    const result = await addToCart(dbOf(c), () => ensureCartId(c), variantId, qty);
    return c.redirect(`${prefix}/cart?r=${result}`, 303);
  });

  checkoutRoutes.post(`${prefix}/cart/update`, async (c) => {
    const body = await c.req.parseBody({ all: true });
    const variantId = typeof body.variantId === "string" ? body.variantId.slice(0, 64) : "";
    // زرار "حذف" بيبعت qty=0 كقيمة تانية، فبناخد آخر قيمة.
    const raw = Array.isArray(body.qty) ? body.qty[body.qty.length - 1] : body.qty;
    const cartId = await currentCartId(c);
    if (cartId && variantId) await setCartQty(dbOf(c), cartId, variantId, Number(raw));
    return c.redirect(`${prefix}/cart`, 303);
  });

  checkoutRoutes.get(`${prefix}/cart`, async (c) => {
    const db = dbOf(c);
    const cartId = await currentCartId(c);
    const lines = cartId ? await cartLines(db, cartId) : [];
    const notice = c.req.query("r");
    const noticeText =
      notice === "added"
        ? k.added
        : notice === "limited"
          ? k.limited
          : notice === "unavailable"
            ? k.addFailed
            : notice === "full"
              ? k.cartFull
              : null;
    let body: Child;
    if (lines.length === 0) {
      body = (
        <div class="rounded-card border border-line p-8 text-center">
          <p class="mb-4">{k.cartEmpty}</p>
          <a href={`${prefix}/products`} class="font-semibold underline">
            {k.continueShopping}
          </a>
        </div>
      );
    } else {
      const [ref, settings] = await Promise.all([checkoutReference(db), getSettings(db)]);
      const { quote: q } = quoteFor(lines, ref, settings, null, null);
      const blocked = lines.some((l) => l.qty > l.available);
      body = (
        <div class="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_20rem]">
          <ul>
            {lines.map((l) => (
              <LineRow line={l} locale={locale} editable />
            ))}
          </ul>
          <aside class="flex min-w-0 flex-col gap-4 self-start rounded-card border border-line p-6">
            <h2 class="text-lg font-bold">{k.summary}</h2>
            <Totals q={q} locale={locale} shippingKnown={false} />
            <FreeShippingBar q={q} locale={locale} />
            {blocked ? (
              <Alert tone="warning">{k.errors.stock}</Alert>
            ) : (
              <a
                href={`${prefix}/checkout`}
                class="flex min-h-12 items-center justify-center rounded-pill bg-ink px-6 font-semibold text-white hover:bg-ink-soft"
              >
                {k.checkout}
              </a>
            )}
          </aside>
        </div>
      );
    }
    return page(
      c,
      locale,
      k.cartTitle,
      `${altPrefix}/cart`,
      <div class="mx-auto max-w-6xl px-6 py-8">
        <h1 class="mb-6 text-2xl font-bold">{k.cartTitle}</h1>
        {noticeText ? (
          <div class="mb-6">
            <Alert tone={notice === "added" ? "success" : "warning"}>{noticeText}</Alert>
          </div>
        ) : null}
        {body}
      </div>,
    );
  });

  async function renderCheckout(
    c: Context<AppEnv>,
    form: Partial<CheckoutForm>,
    errors: FieldErrors,
    topError: string | null,
    status: 200 | 422 | 429 = 200,
  ) {
    const db = dbOf(c);
    const cartId = await currentCartId(c);
    const lines = cartId ? await cartLines(db, cartId) : [];
    if (lines.length === 0) return c.redirect(`${prefix}/cart`, 303);
    const [ref, settings] = await Promise.all([checkoutReference(db), getSettings(db)]);
    let coupon: FoundCoupon | null = null;
    let couponNote: string | null = null;
    if (form.coupon) {
      coupon = await findCoupon(db, form.coupon);
      couponNote = coupon ? k.couponApplied(coupon.code) : k.errors.coupon_invalid;
    }
    const { quote: q, city, hasRate } = quoteFor(lines, ref, settings, form.cityId ?? null, coupon);
    if (coupon && q.couponIssue === "min_subtotal") couponNote = k.errors.coupon_min;
    const siteKey = c.env.TURNSTILE_SITE_KEY;
    if (siteKey) c.set("turnstile", true);
    const v = (key: keyof CheckoutForm) => form[key] ?? "";
    const idem = v("idem") || randomToken(16);
    return page(
      c,
      locale,
      k.checkout,
      `${altPrefix}/checkout`,
      <div class="mx-auto max-w-6xl px-6 py-8">
        <h1 class="mb-6 text-2xl font-bold">{k.checkout}</h1>
        {topError ? (
          <div class="mb-6">
            <Alert tone="danger">{topError}</Alert>
          </div>
        ) : null}
        <form
          method="post"
          action={`${prefix}/checkout`}
          class="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_22rem]"
          novalidate
        >
          <input type="hidden" name="idem" value={idem} />
          <div class="flex flex-col gap-8">
            <fieldset class="min-w-0 grid gap-4 md:grid-cols-2">
              <legend class="mb-2 text-lg font-bold">{k.contact}</legend>
              <Field
                label={k.name}
                name="name"
                value={v("name")}
                required
                autocomplete="name"
                maxlength={100}
                error={errors.name}
              />
              <Field
                label={k.phone}
                name="phone"
                type="tel"
                value={v("phone")}
                required
                autocomplete="tel"
                inputmode="tel"
                dirOverride="ltr"
                hint={k.phoneHint}
                maxlength={20}
                error={errors.phone}
              />
              <Field
                label={k.email}
                name="email"
                type="email"
                value={v("email")}
                autocomplete="email"
                dirOverride="ltr"
                maxlength={120}
                error={errors.email}
              />
            </fieldset>
            <fieldset class="min-w-0 grid gap-4 md:grid-cols-2">
              <legend class="mb-2 text-lg font-bold">{k.address}</legend>
              {errors.address ? (
                <div class="md:col-span-2">
                  <Alert tone="danger">{errors.address}</Alert>
                </div>
              ) : null}
              <div class="flex flex-col gap-2">
                <CitySelect locale={locale} ref={ref} value={v("cityId")} error={errors.city} />
                <button
                  type="submit"
                  name="action"
                  value="quote"
                  class="self-start text-sm font-semibold underline"
                >
                  {k.calcShipping}
                </button>
              </div>
              <Field
                label={k.district}
                name="district"
                value={v("district")}
                required
                maxlength={80}
              />
              <Field label={k.street} name="street" value={v("street")} required maxlength={120} />
              <Field
                label={k.buildingNo}
                name="buildingNo"
                value={v("buildingNo")}
                required
                inputmode="numeric"
                maxlength={6}
              />
              <Field
                label={k.postalCode}
                name="postalCode"
                value={v("postalCode")}
                required
                inputmode="numeric"
                maxlength={5}
                autocomplete="postal-code"
              />
              <Field
                label={k.additionalNo}
                name="additionalNo"
                value={v("additionalNo")}
                inputmode="numeric"
                maxlength={4}
              />
              <div class="flex flex-col gap-2 md:col-span-2">
                <label for="f-note" class="text-sm font-semibold">
                  {k.note}
                </label>
                <textarea
                  id="f-note"
                  name="note"
                  rows={2}
                  maxlength={500}
                  class="rounded-xl border border-line-strong bg-surface px-4 py-3"
                >
                  {v("note")}
                </textarea>
              </div>
            </fieldset>
            <fieldset class="min-w-0 flex flex-col gap-3">
              <legend class="mb-2 text-lg font-bold">{k.payment}</legend>
              <label class="flex items-start gap-3 rounded-2xl border border-ink p-4">
                <input
                  type="radio"
                  name="payment"
                  value="cod"
                  checked
                  class="mt-1 size-5 accent-ink"
                />
                <span>
                  <span class="block font-semibold">{k.cod}</span>
                  <span class="text-sm text-muted">{k.codHint}</span>
                </span>
              </label>
            </fieldset>
          </div>
          <aside class="flex min-w-0 flex-col gap-4 self-start rounded-card border border-line p-6">
            <h2 class="text-lg font-bold">{k.summary}</h2>
            <ul class="flex flex-col gap-2 text-sm">
              {lines.map((l) => (
                <li class="flex justify-between gap-4">
                  <span>
                    {nameOf(locale, l)} × {String(l.qty)}
                  </span>
                  <span dir="ltr">{money(l.unitPrice * l.qty)}</span>
                </li>
              ))}
            </ul>
            <div class="flex items-end gap-2">
              <div class="min-w-0 flex-1">
                <Field
                  label={k.coupon}
                  name="coupon"
                  value={v("coupon")}
                  dirOverride="ltr"
                  maxlength={40}
                />
              </div>
              <button
                type="submit"
                name="action"
                value="quote"
                class="min-h-12 rounded-pill border border-line-strong px-4 text-sm"
              >
                {k.applyCoupon}
              </button>
            </div>
            {couponNote ? (
              <p class="text-sm" role="status">
                {couponNote}
              </p>
            ) : null}
            <Totals q={q} locale={locale} shippingKnown={hasRate} />
            {city && !hasRate ? <Alert tone="warning">{k.errors.no_shipping}</Alert> : null}

            <FreeShippingBar q={q} locale={locale} />
            <label class="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                name="terms"
                value="yes"
                checked={v("terms") === "yes"}
                class="mt-1 size-5 accent-ink"
              />
              <span>
                {k.agreePrefix}{" "}
                <a href={`${prefix}/terms`} class="underline" target="_blank">
                  {k.termsLink}
                </a>
                {k.and}
                <a href={`${prefix}/returns`} class="underline" target="_blank">
                  {k.returnsLink}
                </a>
              </span>
            </label>
            {errors.terms ? (
              <p class="text-sm text-danger" role="alert">
                {errors.terms}
              </p>
            ) : null}
            {siteKey ? (
              <div class="cf-turnstile" data-sitekey={siteKey} data-language={locale}></div>
            ) : null}
            {siteKey ? (
              <script
                src="https://challenges.cloudflare.com/turnstile/v0/api.js"
                async
                defer
              ></script>
            ) : null}
            <button
              type="submit"
              name="action"
              value="place"
              class="min-h-12 rounded-pill bg-ink px-6 font-semibold text-white hover:bg-ink-soft"
            >
              {k.placeOrder}
            </button>
          </aside>
        </form>
      </div>,
      status,
    );
  }

  checkoutRoutes.get(`${prefix}/checkout`, (c) => renderCheckout(c, {}, {}, null));

  checkoutRoutes.post(`${prefix}/checkout`, async (c) => {
    const parsed = checkoutSchema.safeParse(await c.req.parseBody());
    if (!parsed.success) return renderCheckout(c, {}, {}, k.errors.address, 422);
    const form = parsed.data;
    if (form.action !== "place") return renderCheckout(c, form, {}, null);

    const { errors, phone, address } = validate(form, locale);
    if (Object.keys(errors).length > 0 || !phone) {
      return renderCheckout(c, form, errors, null, 422);
    }
    // الضغطة المكررة (نفس المفتاح) ترجع لصفحة الطلب قبل أي فحص تاني: توكن Turnstile
    // بيتستخدم مرة واحدة، والسلة اتمسحت مع الطلب الأول.
    const idem = /^[0-9a-f]{32}$/.test(form.idem) ? form.idem : randomToken(16);
    const accessToken = (await hmacHex(`order-access:${idem}`, c.get("config").HMAC_KEY)).slice(
      0,
      48,
    );
    const orderLink = (number: string) => `${prefix}/order/${number}?k=${accessToken}`;
    const db = dbOf(c);
    const existing = await orderNumberForIdempotency(db, idem);
    if (existing) return c.redirect(orderLink(existing), 303);

    const ip = c.req.header("cf-connecting-ip");
    const { success } = await c.env.CHECKOUT_LIMITER.limit({ key: `checkout:${c.get("ipHash")}` });
    if (!success) return renderCheckout(c, form, {}, k.errors.rate, 429);
    const mode = turnstileMode(
      c.get("config").ENVIRONMENT,
      c.env.TURNSTILE_SECRET_KEY,
      c.env.TURNSTILE_SITE_KEY,
    );
    if (mode === "misconfigured") return renderCheckout(c, form, {}, k.errors.notReady, 422);
    if (mode === "enforce") {
      const ok = await verifyTurnstile(
        c.env.TURNSTILE_SECRET_KEY ?? "",
        form["cf-turnstile-response"],
        ip,
      );
      if (!ok) return renderCheckout(c, form, {}, k.errors.turnstile, 422);
    }

    const cartId = await currentCartId(c);
    if (!cartId) return c.redirect(`${prefix}/cart`, 303);
    const settings = await getSettings(db);
    const result = await placeOrder(db, {
      cartId,
      name: form.name,
      phoneE164: phone,
      email: form.email || null,
      cityId: form.cityId,
      address,
      note: form.note || null,
      couponCode: form.coupon || null,
      idempotencyKey: idem,
      accessToken,
      ipHash: c.get("ipHash"),
      locale,
      encryptionKey: c.get("config").ENCRYPTION_KEY,
      settings,
    });
    if (!result.ok) {
      if (result.error.code === "duplicate") {
        // الضغطتين وصلوا في نفس اللحظة: التانية ترجع لطلب الأولى
        const number = await orderNumberForIdempotency(db, idem);
        if (number) return c.redirect(orderLink(number), 303);
      }
      const e = result.error;
      if (e.code === "empty_cart") return c.redirect(`${prefix}/cart`, 303);
      const fieldError: FieldErrors = e.code === "city" ? { city: k.errors.city } : {};
      return renderCheckout(c, form, fieldError, k.errors[e.code], 422);
    }
    // بعد الرد: إشعار المالك، وتحديث "متوفر/غير متوفر" للمنتجات.
    await inBackground(
      c,
      Promise.all([
        processOutbox(db, channelsFromEnv({ ...c.env, SITE_URL: c.get("config").SITE_URL })),
        refreshProducts(db, result.productIds),
      ]),
    );
    return c.redirect(orderLink(result.number), 303);
  });

  checkoutRoutes.get(`${prefix}/order/:number`, async (c) => {
    const db = dbOf(c);
    const number = c.req.param("number");
    const token = c.req.query("k");
    const order = await findOrderWithToken(db, number, token);
    if (!order) return c.notFound();
    const [details, invoice] = await Promise.all([
      orderDetails(db, order.id),
      invoiceForOrder(db, order.id),
    ]);
    const fresh = Date.now() - order.createdAt < 10 * 60_000;
    return page(
      c,
      locale,
      `${k.orderNumber} ${order.number}`,
      `${altPrefix}/order/${order.number}?k=${token ?? ""}`,
      <div class="mx-auto max-w-3xl px-6 py-10">
        {fresh && order.status === "new" ? (
          <div class="mb-6">
            <Alert tone="success">{k.orderPlaced}</Alert>
          </div>
        ) : null}
        <OrderSummary
          locale={locale}
          order={order}
          items={details.items}
          cityName={details.city ? nameOf(locale, details.city) : ""}
        />
        {order.status === "new" ? <p class="mt-6 text-sm text-muted">{k.orderNextSteps}</p> : null}
        {invoice ? (
          <p class="mt-6">
            <a
              class="font-semibold underline"
              href={`${prefix}/order/${order.number}/invoice?k=${token ?? ""}`}
            >
              {k.viewInvoice}
            </a>
          </p>
        ) : null}
      </div>,
    );
  });

  checkoutRoutes.get(`${prefix}/order/:number/invoice`, async (c) => {
    const db = dbOf(c);
    const order = await findOrderWithToken(db, c.req.param("number"), c.req.query("k"));
    if (!order) return c.notFound();
    const invoice = await invoiceForOrder(db, order.id);
    if (!invoice) return c.notFound();
    return page(
      c,
      locale,
      `${k.invoice} ${invoice.number}`,
      "",
      <div class="px-4 py-8">
        <InvoiceView doc={invoice} orderNumber={order.number} />
      </div>,
    );
  });

  const trackForm = (number: string, phone: string, error: string | null) => (
    <div class="mx-auto max-w-md px-6 py-10">
      <h1 class="mb-2 text-2xl font-bold">{k.trackTitle}</h1>
      <p class="mb-6 text-muted">{k.trackIntro}</p>
      {error ? (
        <div class="mb-4">
          <Alert tone="danger">{error}</Alert>
        </div>
      ) : null}
      <form method="post" action={`${prefix}/track`} class="flex flex-col gap-4">
        <Field
          label={k.orderNumber}
          name="number"
          value={number}
          required
          dirOverride="ltr"
          placeholder="SFH-26-1234567"
          maxlength={20}
        />
        <Field
          label={k.phone}
          name="phone"
          type="tel"
          value={phone}
          required
          dirOverride="ltr"
          inputmode="tel"
          maxlength={20}
        />
        <button type="submit" class="min-h-12 rounded-pill bg-ink px-6 font-semibold text-white">
          {k.track}
        </button>
      </form>
    </div>
  );

  checkoutRoutes.get(`${prefix}/track`, (c) =>
    page(c, locale, k.trackTitle, `${altPrefix}/track`, trackForm("", "", null)),
  );

  checkoutRoutes.post(`${prefix}/track`, async (c) => {
    const body = await c.req.parseBody();
    const number = (typeof body.number === "string" ? body.number : "")
      .trim()
      .toUpperCase()
      .slice(0, 20);
    const phoneRaw = (typeof body.phone === "string" ? body.phone : "").slice(0, 20);
    const { success } = await c.env.CHECKOUT_LIMITER.limit({ key: `track:${c.get("ipHash")}` });
    if (!success)
      return page(
        c,
        locale,
        k.trackTitle,
        `${altPrefix}/track`,
        trackForm(number, phoneRaw, k.errors.rate),
        429,
      );
    const phone = normalizeSaudiMobile(phoneRaw);
    const db = dbOf(c);
    const order = phone ? await findOrderForTracking(db, number, phone) : null;
    if (!order) {
      return page(
        c,
        locale,
        k.trackTitle,
        `${altPrefix}/track`,
        trackForm(number, phoneRaw, k.trackNotFound),
        404,
      );
    }
    const details = await orderDetails(db, order.id);
    return page(
      c,
      locale,
      k.trackTitle,
      `${altPrefix}/track`,
      <div class="mx-auto max-w-3xl px-6 py-10">
        <OrderSummary
          locale={locale}
          order={order}
          items={details.items}
          cityName={details.city ? nameOf(locale, details.city) : ""}
        />
        <ol class="mt-8 flex flex-col gap-2 border-s-2 border-line ps-4 text-sm">
          {details.history.map((h) => (
            <li>
              <span class="font-semibold">{k.statuses[h.toStatus]}</span>
              <span class="text-muted"> — {formatGregorianDate(h.at, locale)}</span>
            </li>
          ))}
        </ol>
      </div>,
    );
  });

  for (const [path, titleKey, field] of [
    ["terms", "termsTitle", locale === "en" ? "termsEn" : "termsAr"],
    ["returns", "returnsTitle", locale === "en" ? "returnsEn" : "returnsAr"],
  ] as const) {
    checkoutRoutes.get(`${prefix}/${path}`, async (c) => {
      const settings = await getSettings(dbOf(c));
      const content = settings[field].trim();
      return page(
        c,
        locale,
        k[titleKey],
        `${altPrefix}/${path}`,
        <article class="mx-auto max-w-3xl px-6 py-10">
          <h1 class="mb-6 text-2xl font-bold">{k[titleKey]}</h1>
          {content ? (
            content
              .split(/\n{2,}/)
              .map((para) => <p class="mb-4 whitespace-pre-line leading-loose">{para}</p>)
          ) : (
            <Alert>{k.policyPending}</Alert>
          )}
        </article>,
      );
    });
  }
}

type OrderRow = NonNullable<Awaited<ReturnType<typeof findOrderWithToken>>>;
type ItemRow = Awaited<ReturnType<typeof orderDetails>>["items"][number];

function OrderSummary({
  locale,
  order,
  items,
  cityName,
}: {
  locale: Locale;
  order: OrderRow;
  items: readonly ItemRow[];
  cityName: string;
}) {
  const k = km(locale);
  const cur = cm(locale).currency;
  return (
    <section class="rounded-card border border-line p-6">
      <div class="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p class="text-sm text-muted">{k.orderNumber}</p>
          <p class="text-2xl font-bold" dir="ltr" data-testid="order-number">
            {order.number}
          </p>
        </div>
        <div class="text-end">
          <p class="text-sm text-muted">{k.orderStatus}</p>
          <p class="font-semibold" data-testid="order-status">
            {k.statuses[order.status]}
          </p>
        </div>
      </div>
      <h2 class="mb-2 font-semibold">{k.items}</h2>
      <ul class="mb-6 flex flex-col gap-2 text-sm">
        {items.map((i) => (
          <li class="flex justify-between gap-4">
            <span>
              {nameOf(locale, i)} × {String(i.qty)}
            </span>
            <span dir="ltr">{money(i.grossHalalas)}</span>
          </li>
        ))}
      </ul>
      <dl class="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
        {order.discountHalalas > 0 ? (
          <>
            <dt class="text-muted">{k.discount}</dt>
            <dd dir="ltr">-{money(order.discountHalalas)}</dd>
          </>
        ) : null}
        <dt class="text-muted">{k.shipping}</dt>
        <dd dir={order.shippingHalalas > 0 ? "ltr" : undefined}>
          {order.shippingHalalas > 0 ? money(order.shippingHalalas) : k.shippingFree}
        </dd>
        {order.codFeeHalalas > 0 ? (
          <>
            <dt class="text-muted">{k.codFee}</dt>
            <dd dir="ltr">{money(order.codFeeHalalas)}</dd>
          </>
        ) : null}
        <dt class="font-bold">{k.total}</dt>
        <dd>
          <Price amount={money(order.totalHalalas)} currency={cur} />
        </dd>
        <dd class="col-span-2 text-xs text-muted">{k.vatNote(money(order.vatHalalas))}</dd>
      </dl>
      <p class="mt-4 text-sm">
        {k.payment}: {k.cod} · {cityName}
      </p>
      {order.expectedDeliveryFrom &&
      order.expectedDeliveryTo &&
      ["new", "confirmed", "preparing", "shipped"].includes(order.status) ? (
        <p class="mt-2 text-sm text-muted">
          {k.delivery(
            formatGregorianDate(Date.parse(`${order.expectedDeliveryFrom}T09:00:00Z`), locale),
            formatGregorianDate(Date.parse(`${order.expectedDeliveryTo}T09:00:00Z`), locale),
          )}
        </p>
      ) : null}
      {order.trackingNumber ? (
        <p class="mt-2 text-sm">
          {k.trackingNumber}: <span dir="ltr">{order.trackingNumber}</span>
          {order.carrier ? ` (${order.carrier})` : ""}
        </p>
      ) : null}
    </section>
  );
}

register("ar");
register("en");
