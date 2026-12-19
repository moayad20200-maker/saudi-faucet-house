/**
 * السلة والطلب (المرحلة 2). القواعد:
 * - السيرفر بيعيد حساب كل الأسعار من القاعدة، ومش بيصدّق أي رقم جاي من المتصفح.
 * - الطلب كله batch واحد (transaction): الطلب + البنود + حجز المخزون + الكوبون + السجل + الـ outbox.
 *   لو أي خطوة فشلت (trigger المخزون أو الكوبون، أو تكرار الـ idempotency key) الكل بيترجع.
 * - القراءات اللي فيها JOIN بـ Promise.all مش db.batch (مشكلة أسماء الأعمدة، شوف catalog/service.ts).
 */
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { brands, productVariants, products } from "../../db/catalog";
import {
  cartItems,
  carts,
  cities,
  codBlocklist,
  couponRedemptions,
  coupons,
  holidays,
  orderDiscounts,
  orderItems,
  orderStatusHistory,
  orders,
  outbox,
  regions,
  shippingRates,
} from "../../db/commerce";
import { encryptField, randomToken, sha256Hex, timingSafeEqual } from "../../lib/crypto";
import { deliveryWindow } from "../../lib/delivery";
import { halalas, type Halalas } from "../../lib/money";
import type { StoreSettings } from "../settings/service";
import { visibleProducts } from "../catalog/service";
import { quote, type CouponRule, type Quote } from "./pricing";

export type Db = DrizzleD1Database & { $client: D1Database };

export const CART_COOKIE = "sfh_cart";
export const CART_TTL_S = 60 * 60 * 24 * 30;
export const MAX_LINE_QTY = 20;
export const MAX_CART_LINES = 30;
/** عالي شوية عشان شبكات الموبايل (CGNAT) بتشارك نفس الـ IP بين عملاء كتير. */
const IP_ORDERS_PER_DAY = 30;
const ITEMS_PER_INSERT = 5;
function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
const DAY_MS = 86_400_000;

// ───────────────────────── السلة ─────────────────────────

export async function findCartId(db: Db, token: string | undefined): Promise<string | null> {
  if (!token || token.length > 100) return null;
  const [row] = await db
    .select({ id: carts.id })
    .from(carts)
    .where(eq(carts.tokenHash, await sha256Hex(token)))
    .limit(1);
  return row?.id ?? null;
}

export async function createCart(db: Db): Promise<{ id: string; token: string }> {
  const token = randomToken(24);
  const id = crypto.randomUUID();
  const now = Date.now();
  await db
    .insert(carts)
    .values({ id, tokenHash: await sha256Hex(token), createdAt: now, updatedAt: now });
  return { id, token };
}

export interface CartLine {
  readonly variantId: string;
  readonly productId: string;
  readonly sku: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly slugAr: string;
  readonly slugEn: string;
  readonly brandAr: string | null;
  readonly brandEn: string | null;
  readonly finish: string | null;
  readonly unitPrice: Halalas;
  readonly compareAt: Halalas | null;
  readonly qty: number;
  readonly available: number;
  readonly weightG: number | null;
  readonly costHalalas: number | null;
}

/** بنود السلة لمنتجات ظاهرة بس (المنتج اللي اتخفى أو اتمسح بيختفي من السلة تلقائياً). */
export async function cartLines(db: Db, cartId: string, now = Date.now()): Promise<CartLine[]> {
  const rows = await db
    .select({
      item: cartItems,
      v: productVariants,
      p: {
        id: products.id,
        nameAr: products.nameAr,
        nameEn: products.nameEn,
        slugAr: products.slugAr,
        slugEn: products.slugEn,
      },
      b: { nameAr: brands.nameAr, nameEn: brands.nameEn },
    })
    .from(cartItems)
    .innerJoin(productVariants, eq(productVariants.id, cartItems.variantId))
    .innerJoin(products, eq(products.id, productVariants.productId))
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(
      and(eq(cartItems.cartId, cartId), isNull(productVariants.deletedAt), visibleProducts(now)),
    )
    .orderBy(cartItems.addedAt);
  return rows.map(({ item, v, p, b }) => ({
    variantId: v.id,
    productId: p.id,
    sku: v.sku,
    nameAr: p.nameAr,
    nameEn: p.nameEn,
    slugAr: p.slugAr,
    slugEn: p.slugEn,
    brandAr: b?.nameAr ?? null,
    brandEn: b?.nameEn ?? null,
    finish: v.finish,
    unitPrice: halalas(v.priceHalalas),
    compareAt: v.compareAtHalalas === null ? null : halalas(v.compareAtHalalas),
    qty: item.qty,
    available: Math.max(0, v.stockQty - v.reservedQty),
    weightG: v.weightG,
    costHalalas: v.costHalalas,
  }));
}

export async function cartCount(db: Db, cartId: string | null): Promise<number> {
  if (!cartId) return 0;
  const [row] = await db
    .select({ n: sql<number>`coalesce(sum(${cartItems.qty}), 0)` })
    .from(cartItems)
    .where(eq(cartItems.cartId, cartId));
  return row?.n ?? 0;
}

export type AddResult = "added" | "unavailable" | "limited" | "full";

/** إضافة للسلة: الكمية ما تعدّيش المتاح ولا حد السطر. */
export async function addToCart(
  db: Db,
  cart: string | (() => Promise<string>),
  variantId: string,
  qty: number,
  now = Date.now(),
): Promise<AddResult> {
  const [found] = await db
    .select({ v: productVariants })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        eq(productVariants.id, variantId),
        isNull(productVariants.deletedAt),
        visibleProducts(now),
      ),
    )
    .limit(1);
  if (!found) return "unavailable";
  const available = Math.max(0, found.v.stockQty - found.v.reservedQty);
  if (available === 0) return "unavailable";
  const cartId = typeof cart === "string" ? cart : await cart();
  const [existing, lines] = await Promise.all([
    db
      .select({ qty: cartItems.qty })
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)))
      .limit(1),
    db.select({ n: count() }).from(cartItems).where(eq(cartItems.cartId, cartId)),
  ]);
  const current = existing[0]?.qty ?? 0;
  if (current === 0 && (lines[0]?.n ?? 0) >= MAX_CART_LINES) return "full";
  const wanted = current + Math.max(1, Math.floor(qty));
  const next = Math.min(wanted, available, MAX_LINE_QTY);
  await db.batch([
    db
      .insert(cartItems)
      .values({ cartId, variantId, qty: next, addedAt: now })
      .onConflictDoUpdate({ target: [cartItems.cartId, cartItems.variantId], set: { qty: next } }),
    db.update(carts).set({ updatedAt: now }).where(eq(carts.id, cartId)),
  ]);
  return next < wanted ? "limited" : "added";
}

export async function setCartQty(db: Db, cartId: string, variantId: string, qty: number) {
  const where = and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId));
  const whole = Number.isFinite(qty) ? Math.floor(qty) : 0;
  if (whole < 1) {
    await db.delete(cartItems).where(where);
    return;
  }
  await db
    .update(cartItems)
    .set({ qty: Math.min(whole, MAX_LINE_QTY) })
    .where(where);
}

// ───────────────────────── بيانات الطلب ─────────────────────────

export interface CityOption {
  readonly id: string;
  readonly regionId: string;
  readonly nameAr: string;
  readonly nameEn: string;
  readonly regionAr: string;
  readonly regionEn: string;
}

export async function checkoutReference(db: Db) {
  const [regionRows, cityRows, rates, holidayRows] = await Promise.all([
    db.select().from(regions).orderBy(regions.sort),
    db.select().from(cities).orderBy(cities.sort),
    db.select().from(shippingRates).where(eq(shippingRates.active, true)),
    db.select({ date: holidays.date }).from(holidays),
  ]);
  const regionById = new Map(regionRows.map((r) => [r.id, r]));
  const cityOptions: CityOption[] = cityRows.map((c) => ({
    id: c.id,
    regionId: c.regionId,
    nameAr: c.nameAr,
    nameEn: c.nameEn,
    regionAr: regionById.get(c.regionId)?.nameAr ?? "",
    regionEn: regionById.get(c.regionId)?.nameEn ?? "",
  }));
  return {
    regions: regionRows,
    cities: cityOptions,
    rates: new Map(rates.map((r) => [r.regionId, r])),
    holidays: new Set(holidayRows.map((h) => h.date)),
  };
}

export type CheckoutReference = Awaited<ReturnType<typeof checkoutReference>>;

export interface FoundCoupon {
  readonly id: string;
  readonly code: string;
  readonly rule: CouponRule;
  readonly perPhoneLimit: number;
}

export async function findCoupon(
  db: Db,
  code: string,
  now = Date.now(),
): Promise<FoundCoupon | null> {
  const normalized = code.trim().toUpperCase();
  if (!normalized || normalized.length > 40) return null;
  const [c] = await db.select().from(coupons).where(eq(coupons.code, normalized)).limit(1);
  if (!c?.active) return null;
  if (c.startsAt !== null && c.startsAt > now) return null;
  if (c.endsAt !== null && c.endsAt < now) return null;
  if (c.maxUses !== null && c.usedCount >= c.maxUses) return null;
  return {
    id: c.id,
    code: c.code,
    perPhoneLimit: c.perPhoneLimit,
    rule: {
      kind: c.kind,
      valueBp: c.valueBp,
      valueHalalas: c.valueHalalas === null ? null : halalas(c.valueHalalas),
      maxDiscountHalalas: c.maxDiscountHalalas === null ? null : halalas(c.maxDiscountHalalas),
      minSubtotalHalalas: c.minSubtotalHalalas === null ? null : halalas(c.minSubtotalHalalas),
    },
  };
}

/** عرض السعر للسلة/صفحة الطلب: نفس الحساب اللي بيتحفظ مع الطلب. */
export function quoteFor(
  lines: readonly CartLine[],
  ref: CheckoutReference,
  settings: StoreSettings,
  cityId: string | null,
  coupon: FoundCoupon | null,
): { quote: Quote; city: CityOption | null; hasRate: boolean } {
  const city = cityId ? (ref.cities.find((c) => c.id === cityId) ?? null) : null;
  const rate = city ? ref.rates.get(city.regionId) : undefined;
  return {
    city,
    hasRate: rate !== undefined,
    quote: quote({
      lines: lines.map((l) => ({ unitPrice: l.unitPrice, qty: l.qty, weightG: l.weightG })),
      coupon: coupon?.rule ?? null,
      shipping: rate
        ? { baseHalalas: halalas(rate.baseHalalas), perKgHalalas: halalas(rate.perKgHalalas) }
        : null,
      settings: {
        freeShippingThresholdHalalas:
          settings.freeShippingThresholdHalalas === null
            ? null
            : halalas(settings.freeShippingThresholdHalalas),
        codFeeHalalas: halalas(settings.codFeeHalalas),
      },
      cod: true,
    }),
  };
}

// ───────────────────────── إنشاء الطلب ─────────────────────────

export interface NationalAddress {
  readonly district: string;
  readonly street: string;
  readonly buildingNo: string;
  readonly postalCode: string;
  readonly additionalNo: string;
}

export interface PlaceOrderInput {
  readonly cartId: string;
  readonly name: string;
  readonly phoneE164: string;
  readonly email: string | null;
  readonly cityId: string;
  readonly address: NationalAddress;
  readonly note: string | null;
  readonly couponCode: string | null;
  readonly idempotencyKey: string;
  /** رابط الطلب السري: بيتحسب من مفتاح الـ idempotency (HMAC) عشان الضغطة المكررة ترجع لنفس الطلب. */
  readonly accessToken: string;
  readonly ipHash: string;
  readonly locale: "ar" | "en";
  readonly encryptionKey: string;
  readonly settings: StoreSettings;
  readonly now?: number;
}

export type PlaceOrderError =
  | { code: "empty_cart" }
  | { code: "city" }
  | { code: "no_shipping" }
  | { code: "stock"; sku: string }
  | { code: "coupon_invalid" }
  | { code: "coupon_min" }
  | { code: "coupon_used" }
  | { code: "cod_disabled" }
  | { code: "cod_max" }
  | { code: "cod_blocked" }
  | { code: "too_many" }
  | { code: "duplicate" };

export type PlaceOrderResult =
  | { ok: true; orderId: string; number: string; token: string; productIds: string[] }
  | { ok: false; error: PlaceOrderError };

/** SFH-26-1234567: 7 أرقام عشوائية (مش متتالية عشان ما يتعرفش عدد الطلبات). */
export function newOrderNumber(now: number): string {
  const yy = new Date(now).getUTCFullYear() % 100;
  const n = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
  return `SFH-${String(yy).padStart(2, "0")}-${String(1_000_000 + (n % 9_000_000))}`;
}

function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current instanceof Error && depth < 4; depth++) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

/** رقم الطلب اللي اتسجل بنفس مفتاح الضغطة (لو موجود). */
export async function orderNumberForIdempotency(db: Db, key: string): Promise<string | null> {
  const [row] = await db
    .select({ number: orders.number })
    .from(orders)
    .where(eq(orders.idempotencyKey, key))
    .limit(1);
  return row?.number ?? null;
}

export async function placeOrder(db: Db, input: PlaceOrderInput): Promise<PlaceOrderResult> {
  const now = input.now ?? Date.now();
  const fail = (error: PlaceOrderError): PlaceOrderResult => ({ ok: false, error });

  // تكرار نفس الضغطة (idempotency): الطلب اتسجل قبل كده.
  const [dup] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(eq(orders.idempotencyKey, input.idempotencyKey))
    .limit(1);
  if (dup) return fail({ code: "duplicate" });

  const [lines, ref] = await Promise.all([cartLines(db, input.cartId, now), checkoutReference(db)]);
  if (lines.length === 0) return fail({ code: "empty_cart" });
  const short = lines.find((l) => l.qty > l.available);
  if (short) return fail({ code: "stock", sku: short.sku });

  const s = input.settings;
  if (!s.codEnabled) return fail({ code: "cod_disabled" });

  const since = now - DAY_MS;
  const [byPhone, byIp, blocked] = await Promise.all([
    db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.contactPhoneE164, input.phoneE164), gt(orders.createdAt, since))),
    db
      .select({ n: count() })
      .from(orders)
      .where(and(eq(orders.ipHash, input.ipHash), gt(orders.createdAt, since))),
    db
      .select({ p: codBlocklist.phoneE164 })
      .from(codBlocklist)
      .where(eq(codBlocklist.phoneE164, input.phoneE164))
      .limit(1),
  ]);
  if ((byPhone[0]?.n ?? 0) >= s.maxOrdersPerPhonePerDay || (byIp[0]?.n ?? 0) >= IP_ORDERS_PER_DAY) {
    return fail({ code: "too_many" });
  }
  if (blocked.length > 0) return fail({ code: "cod_blocked" });

  let coupon: FoundCoupon | null = null;
  if (input.couponCode) {
    coupon = await findCoupon(db, input.couponCode, now);
    if (!coupon) return fail({ code: "coupon_invalid" });
    const [used] = await db
      .select({ n: count() })
      .from(couponRedemptions)
      .where(
        and(
          eq(couponRedemptions.couponId, coupon.id),
          eq(couponRedemptions.phoneE164, input.phoneE164),
        ),
      );
    if ((used?.n ?? 0) >= coupon.perPhoneLimit) return fail({ code: "coupon_used" });
  }

  const priced = quoteFor(lines, ref, s, input.cityId, coupon);
  if (!priced.city) return fail({ code: "city" });
  if (!priced.hasRate) return fail({ code: "no_shipping" });
  const q = priced.quote;
  if (coupon && q.couponIssue === "min_subtotal") return fail({ code: "coupon_min" });
  if (s.codMaxHalalas !== null && q.total > s.codMaxHalalas) return fail({ code: "cod_max" });

  const rate = ref.rates.get(priced.city.regionId);
  const window = rate
    ? deliveryWindow(now, s.processingDays, rate.minDays, rate.maxDays, ref.holidays)
    : null;
  const addressEnc = await encryptField(JSON.stringify(input.address), input.encryptionKey);
  const token = input.accessToken;
  const accessTokenHash = await sha256Hex(token);

  for (let attempt = 0; attempt < 3; attempt++) {
    const orderId = crypto.randomUUID();
    const number = newOrderNumber(now);
    const statements = [
      db.insert(orders).values({
        id: orderId,
        number,
        accessTokenHash,
        idempotencyKey: input.idempotencyKey,
        paymentMethod: "cod",
        customerName: input.name,
        contactPhoneE164: input.phoneE164,
        contactEmail: input.email,
        regionId: priced.city.regionId,
        cityId: priced.city.id,
        addressEnc,
        shippingZoneSnapshot: `${priced.city.regionAr} / ${priced.city.nameAr}`,
        customerNote: input.note,
        subtotalHalalas: q.subtotal,
        discountHalalas: q.discount,
        shippingHalalas: q.shipping,
        codFeeHalalas: q.codFee,
        totalHalalas: q.total,
        vatHalalas: q.vat,
        weightKg: q.weightKg,
        locale: input.locale,
        termsVersion: s.termsVersion,
        termsAcceptedAt: now,
        expectedDeliveryFrom: window?.from ?? null,
        expectedDeliveryTo: window?.to ?? null,
        ipHash: input.ipHash,
        createdAt: now,
        updatedAt: now,
        statusChangedAt: now,
      }),
      // D1: أقصى 100 parameter للجملة، وكل سطر 16 ← دفعات من 5 سطور (كلها جوه نفس الـ batch).
      ...chunk(
        lines.map((l, i) => {
          const pl = q.lines[i];
          return {
            id: crypto.randomUUID(),
            orderId,
            productId: l.productId,
            variantId: l.variantId,
            sku: l.sku,
            nameAr: l.nameAr,
            nameEn: l.nameEn,
            finishSnapshot: l.finish,
            unitPriceHalalas: l.unitPrice,
            qty: l.qty,
            lineDiscountHalalas: pl?.discount ?? 0,
            grossHalalas: pl?.gross ?? 0,
            vatHalalas: pl?.vat ?? 0,
            netHalalas: pl?.net ?? 0,
            unitCostHalalasSnapshot: l.costHalalas,
            weightG: l.weightG,
          };
        }),
        ITEMS_PER_INSERT,
      ).map((rows) => db.insert(orderItems).values(rows)),
      // الحجز: الـ trigger بيرفض لو المحجوز عدّى المخزون (طلبين في نفس اللحظة).
      ...lines.map((l) =>
        db
          .update(productVariants)
          .set({ reservedQty: sql`${productVariants.reservedQty} + ${l.qty}`, updatedAt: now })
          .where(eq(productVariants.id, l.variantId)),
      ),
      db.insert(orderStatusHistory).values({
        orderId,
        fromStatus: null,
        toStatus: "new",
        actorType: "customer",
        at: now,
      }),
      db.insert(outbox).values({
        id: crypto.randomUUID(),
        kind: "order.placed",
        payload: JSON.stringify({ orderId }),
        nextAttemptAt: now,
        createdAt: now,
      }),
      // البنود اللي اتطلبت بس (بند اتضاف من تاب تاني يفضل في السلة)
      db.delete(cartItems).where(
        and(
          eq(cartItems.cartId, input.cartId),
          inArray(
            cartItems.variantId,
            lines.map((l) => l.variantId),
          ),
        ),
      ),
      ...(coupon && q.discount > 0
        ? [
            db
              .update(coupons)
              .set({ usedCount: sql`${coupons.usedCount} + 1`, updatedAt: now })
              .where(eq(coupons.id, coupon.id)),
            db.insert(couponRedemptions).values({
              couponId: coupon.id,
              orderId,
              phoneE164: input.phoneE164,
              createdAt: now,
            }),
            db.insert(orderDiscounts).values({
              orderId,
              source: "coupon",
              refId: coupon.id,
              code: coupon.code,
              amountHalalas: q.discount,
            }),
          ]
        : []),
    ] as const;
    try {
      await db.batch(statements);
      return {
        ok: true,
        orderId,
        number,
        token,
        productIds: [...new Set(lines.map((l) => l.productId))],
      };
    } catch (err) {
      const text = errorText(err);
      if (text.includes("stock_unavailable")) return fail({ code: "stock", sku: "" });
      if (text.includes("coupon_exhausted")) return fail({ code: "coupon_invalid" });
      if (text.includes("orders.idempotency_key")) return fail({ code: "duplicate" });
      if (text.includes("orders.number")) continue; // رقم مكرر (نادر جداً): رقم جديد
      throw err;
    }
  }
  throw new Error("could not allocate an order number");
}

// ───────────────────────── قراءة الطلب للعميل ─────────────────────────

/** الطلب برقمه + رمز الدخول اللي في رابط صفحة التأكيد (مقارنة ثابتة الوقت). */
export async function findOrderWithToken(db: Db, number: string, token: string | undefined) {
  if (!token || token.length > 100 || !/^SFH-\d{2}-\d{7}$/.test(number)) return null;
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.number, number), isNull(orders.deletedAt)))
    .limit(1);
  if (!order) return null;
  return timingSafeEqual(order.accessTokenHash, await sha256Hex(token)) ? order : null;
}

/** تتبع من غير دخول: رقم الطلب + رقم الجوال (PROMPT 4.8). */
export async function findOrderForTracking(db: Db, number: string, phoneE164: string) {
  if (!/^SFH-\d{2}-\d{7}$/.test(number)) return null;
  const [order] = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.number, number),
        eq(orders.contactPhoneE164, phoneE164),
        isNull(orders.deletedAt),
      ),
    )
    .limit(1);
  return order ?? null;
}

export async function orderDetails(db: Db, orderId: string) {
  const [items, history, city] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, orderId)),
    db
      .select()
      .from(orderStatusHistory)
      .where(eq(orderStatusHistory.orderId, orderId))
      .orderBy(orderStatusHistory.at),
    db
      .select({ city: cities, region: regions })
      .from(orders)
      .innerJoin(cities, eq(cities.id, orders.cityId))
      .innerJoin(regions, eq(regions.id, orders.regionId))
      .where(eq(orders.id, orderId))
      .limit(1),
  ]);
  return { items, history, city: city[0]?.city ?? null, region: city[0]?.region ?? null };
}
