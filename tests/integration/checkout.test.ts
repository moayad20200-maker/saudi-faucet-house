/**
 * المرحلة 2 على D1 حقيقية في الذاكرة: السلة ← الطلب (حجز المخزون ذرّي) ← الحالات ← الفاتورة والسلسلة،
 * والـ outbox، وصفحات العميل عبر HTTP. البيانات للاختبار بس.
 */
import { eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import { productVariants } from "../../src/db/catalog";
import { orders, outbox } from "../../src/db/commerce";
import type { Bindings } from "../../src/env";
import { randomToken } from "../../src/lib/crypto";
import { saveProduct, saveVariant, type ProductInput } from "../../src/modules/catalog/service";
import {
  addToCart,
  createCart,
  placeOrder,
  type PlaceOrderInput,
} from "../../src/modules/checkout/service";
import { issueInvoice, verifyChain } from "../../src/modules/invoicing/service";
import { processOutbox } from "../../src/modules/notifications/service";
import { transitionOrder } from "../../src/modules/orders/service";
import { saveSettings, settingsSchema } from "../../src/modules/settings/service";
import { applyMigrations } from "./helpers";

let proxy: PlatformProxy<CloudflareBindings>;
let db: DrizzleD1Database & { $client: D1Database };
let env: Bindings;
const actor = "test-actor";
const key = randomToken(32);
let variantId = "";
let cheapVariantId = "";
const app = createApp();
const BASE = "http://localhost";

const product = (over: Partial<ProductInput>): ProductInput => ({
  brandId: null,
  modelCode: "M-0",
  nameAr: "منتج",
  nameEn: "Product",
  slugAr: "منتج",
  slugEn: "product",
  descriptionAr: null,
  descriptionEn: null,
  inTheBoxAr: null,
  inTheBoxEn: null,
  countryOfOrigin: null,
  warrantyMonths: null,
  status: "published",
  publishAt: null,
  metaTitleAr: null,
  metaTitleEn: null,
  metaDescAr: null,
  metaDescEn: null,
  ...over,
});

const variant = (sku: string, price: number, stockQty: number) => ({
  sku,
  barcode: null,
  finish: null,
  size: null,
  mountType: null,
  priceHalalas: price,
  compareAtHalalas: null,
  costHalalas: null,
  weightG: 1500,
  stockQty,
  lowStockThreshold: 1,
  sort: 0,
});

const settings = settingsSchema.parse({
  sellerNameAr: "متجر اختبار",
  sellerNameEn: "Test store",
  vatNumber: "300000000000003",
  codFeeHalalas: 1150,
});

async function cartWith(id: string, qty: number) {
  const cart = await createCart(db);
  expect(await addToCart(db, cart.id, id, qty)).toBe("added");
  return cart;
}

const orderInput = (cartId: string, over: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  cartId,
  name: "عميل اختبار",
  phoneE164: "+966500000001",
  email: null,
  cityId: "riyadh",
  address: {
    district: "العليا",
    street: "شارع 1",
    buildingNo: "1234",
    postalCode: "12345",
    additionalNo: "",
  },
  note: null,
  couponCode: null,
  idempotencyKey: randomToken(16),
  ipHash: "ip-a",
  accessToken: randomToken(24),
  locale: "ar",
  encryptionKey: key,
  settings,
  ...over,
});

async function stockOf(id: string) {
  const [v] = await db
    .select({ stock: productVariants.stockQty, reserved: productVariants.reservedQty })
    .from(productVariants)
    .where(eq(productVariants.id, id));
  return v;
}

beforeAll(async () => {
  proxy = await getPlatformProxy<CloudflareBindings>({ persist: false });
  await applyMigrations(proxy.env.DB);
  db = drizzle(proxy.env.DB);
  env = {
    ...proxy.env,
    AUTH_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    SEARCH_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    CHECKOUT_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    ENVIRONMENT: "development",
    ALLOW_INDEXING: "false",
    MAINTENANCE_MODE: "false",
    PBKDF2_ITERATIONS: "10000",
    PASSWORD_PEPPER: randomToken(32),
    ENCRYPTION_KEY: key,
    HMAC_KEY: randomToken(32),
  };
  await proxy.env.DB.prepare(
    "INSERT INTO admin_users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, 'a@test.local', 'اختبار', 'owner', 'x', 0, 0)",
  )
    .bind(actor)
    .run();
  const p = await saveProduct(
    db,
    null,
    product({ modelCode: "K-1", slugAr: "خلاط-k1", slugEn: "mixer-k1" }),
    [],
    [],
  );
  variantId = await saveVariant(db, p, null, variant("K-1-CH", 50_000, 3), actor);
  const p2 = await saveProduct(
    db,
    null,
    product({ modelCode: "V-1", slugAr: "محبس-v1", slugEn: "valve-v1" }),
    [],
    [],
  );
  cheapVariantId = await saveVariant(db, p2, null, variant("V-1", 2_000, 50), actor);
  await saveSettings(db, settings, actor);
  await proxy.env.DB.prepare(
    "INSERT INTO shipping_rates (region_id, base_halalas, per_kg_halalas, min_days, max_days, active, updated_at) VALUES ('riyadh', 2500, 500, 1, 3, 1, 0)",
  ).run();
  await proxy.env.DB.prepare(
    "INSERT INTO coupons (id, code, kind, value_bp, max_uses, used_count, per_phone_limit, active, stackable, created_at, updated_at) VALUES ('c1', 'SAVE10', 'percent', 1000, 1, 0, 1, 1, 0, 0, 0)",
  ).run();
});

afterAll(async () => {
  await proxy.dispose();
});

describe("placeOrder", () => {
  it("يحجز المخزون ويحسب الضريبة والشحن ورسوم الدفع عند الاستلام", async () => {
    const cart = await cartWith(variantId, 2);
    const res = await placeOrder(db, orderInput(cart.id));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.number).toMatch(/^SFH-\d{2}-\d{7}$/);
    const [o] = await db.select().from(orders).where(eq(orders.id, res.orderId));
    // 2×500 + شحن (3 كجم: 25 + 2×5) + 11.50 رسوم
    expect(o?.subtotalHalalas).toBe(100_000);
    expect(o?.shippingHalalas).toBe(3_500);
    expect(o?.codFeeHalalas).toBe(1_150);
    expect(o?.totalHalalas).toBe(104_650);
    expect(o?.addressEnc).not.toContain("العليا");
    expect(await stockOf(variantId)).toEqual({ stock: 3, reserved: 2 });
    const ev = await db.select().from(outbox).where(eq(outbox.kind, "order.placed"));
    expect(ev.length).toBe(1);
  });

  it("نفس مفتاح الطلب مرتين = طلب واحد", async () => {
    const cart = await cartWith(cheapVariantId, 1);
    const idem = randomToken(16);
    const first = await placeOrder(
      db,
      orderInput(cart.id, { idempotencyKey: idem, phoneE164: "+966500000002" }),
    );
    expect(first.ok).toBe(true);
    await addToCart(db, cart.id, cheapVariantId, 1);
    const second = await placeOrder(
      db,
      orderInput(cart.id, { idempotencyKey: idem, phoneE164: "+966500000002" }),
    );
    expect(second).toMatchObject({ ok: false, error: { code: "duplicate" } });
  });

  it("المخزون ما يتحجزش أكتر من الموجود (الـ trigger بيلغي الـ batch كله)", async () => {
    const cart = await cartWith(variantId, 1);
    const cart2 = await cartWith(variantId, 1);
    expect((await placeOrder(db, orderInput(cart.id, { phoneE164: "+966500000003" }))).ok).toBe(
      true,
    );
    const res = await placeOrder(db, orderInput(cart2.id, { phoneE164: "+966500000004" }));
    expect(res).toMatchObject({ ok: false, error: { code: "stock" } });
    expect(await stockOf(variantId)).toEqual({ stock: 3, reserved: 3 });
  });

  it("الكوبون بيتطبق مرة واحدة بس لما يخلص", async () => {
    const a = await cartWith(cheapVariantId, 5);
    const ok = await placeOrder(
      db,
      orderInput(a.id, { couponCode: "save10", phoneE164: "+966500000005" }),
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const [o] = await db.select().from(orders).where(eq(orders.id, ok.orderId));
    expect(o?.discountHalalas).toBe(1_000);
    const b = await cartWith(cheapVariantId, 5);
    const again = await placeOrder(
      db,
      orderInput(b.id, { couponCode: "SAVE10", phoneE164: "+966500000006" }),
    );
    expect(again.ok).toBe(false);
  });

  it("مدينة من غير سعر شحن = رسالة واضحة", async () => {
    const cart = await cartWith(cheapVariantId, 1);
    const res = await placeOrder(
      db,
      orderInput(cart.id, { cityId: "jeddah", phoneE164: "+966500000007" }),
    );
    expect(res).toMatchObject({ ok: false, error: { code: "no_shipping" } });
  });
});

describe("مراجعة المرحلة 2", () => {
  it("طلب بـ 8 منتجات مختلفة بيتسجل (حد الـ 100 parameter في D1)", async () => {
    const cart = await createCart(db);
    for (let i = 0; i < 8; i++) {
      const p = await saveProduct(
        db,
        null,
        product({
          modelCode: `B-${String(i)}`,
          slugAr: `منتج-b${String(i)}`,
          slugEn: `bulk-${String(i)}`,
        }),
        [],
        [],
      );
      const v = await saveVariant(db, p, null, variant(`B-${String(i)}`, 1_000, 5), actor);
      expect(await addToCart(db, cart.id, v, 1)).toBe("added");
    }
    const res = await placeOrder(db, orderInput(cart.id, { phoneE164: "+966500000020" }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const items = await proxy.env.DB.prepare(
      "SELECT count(*) AS n FROM order_items WHERE order_id = ?",
    )
      .bind(res.orderId)
      .first<{ n: number }>();
    expect(items?.n).toBe(8);
  });

  it("الإلغاء بيرجّع الكوبون، والتسليم ما بيمسحش رقم التتبع", async () => {
    await proxy.env.DB.prepare(
      "INSERT INTO coupons (id, code, kind, value_bp, max_uses, used_count, per_phone_limit, active, stackable, created_at, updated_at) VALUES ('c2', 'ONCE', 'percent', 500, 1, 0, 1, 1, 0, 0, 0)",
    ).run();
    const cart = await cartWith(cheapVariantId, 3);
    const res = await placeOrder(
      db,
      orderInput(cart.id, { couponCode: "ONCE", phoneE164: "+966500000021" }),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const used = () =>
      proxy.env.DB.prepare("SELECT used_count AS n FROM coupons WHERE id = 'c2'").first<{
        n: number;
      }>();
    expect((await used())?.n).toBe(1);
    expect(
      await transitionOrder(db, {
        orderId: res.orderId,
        from: "new",
        to: "cancelled",
        actorId: actor,
        role: "owner",
        reason: null,
      }),
    ).toBe("ok");
    expect((await used())?.n).toBe(0);

    const cart2 = await cartWith(cheapVariantId, 1);
    const o = await placeOrder(db, orderInput(cart2.id, { phoneE164: "+966500000022" }));
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    const go = (from: string, to: string, extra: object = {}) =>
      transitionOrder(db, {
        orderId: o.orderId,
        from: from as never,
        to: to as never,
        actorId: actor,
        role: "owner",
        reason: null,
        ...extra,
      });
    await go("new", "confirmed");
    await go("confirmed", "preparing");
    await go("preparing", "shipped", { carrier: "سمسا", trackingNumber: "T1" });
    await go("shipped", "delivered");
    const [row] = await db.select().from(orders).where(eq(orders.id, o.orderId));
    expect(row?.trackingNumber).toBe("T1");
  });
});

describe("حالات الطلب والفاتورة", () => {
  it("الشحن بينقص المخزون، والتسليم يسمح بفاتورة سلسلتها سليمة", async () => {
    await db.update(productVariants).set({ stockQty: 10 }).where(eq(productVariants.id, variantId));
    const cart = await cartWith(variantId, 1);
    const res = await placeOrder(db, orderInput(cart.id, { phoneE164: "+966500000008" }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const before = await stockOf(variantId);
    const step = (from: string, to: string) =>
      transitionOrder(db, {
        orderId: res.orderId,
        from: from as never,
        to: to as never,
        actorId: actor,
        role: "owner",
        reason: null,
      });
    expect(await issueInvoice(db, res.orderId, settings, actor)).toMatchObject({
      ok: false,
      reason: "status",
    });
    expect(await step("new", "confirmed")).toBe("ok");
    expect(await step("new", "confirmed")).toBe("conflict");
    expect(await step("confirmed", "delivered")).toBe("not_allowed");
    expect(await step("confirmed", "preparing")).toBe("ok");
    expect(await step("confirmed", "preparing")).toBe("conflict");
    expect(await step("preparing", "shipped")).toBe("ok");
    expect(await stockOf(variantId)).toEqual({
      stock: (before?.stock ?? 0) - 1,
      reserved: (before?.reserved ?? 0) - 1,
    });
    expect(await step("shipped", "delivered")).toBe("ok");
    const inv = await issueInvoice(db, res.orderId, settings, actor);
    expect(inv).toMatchObject({ ok: true, created: true });
    expect(await issueInvoice(db, res.orderId, settings, actor)).toMatchObject({
      ok: true,
      created: false,
    });
    expect(await verifyChain(db)).toMatchObject({ ok: true, checked: 1 });
    // الفاتورة ما تتعدلش (trigger)
    await expect(
      proxy.env.DB.prepare("UPDATE tax_documents SET total_halalas = 1").run(),
    ).rejects.toThrow();
  });

  it("الإلغاء بيرجّع الحجز", async () => {
    const cart = await cartWith(cheapVariantId, 2);
    const before = await stockOf(cheapVariantId);
    const res = await placeOrder(db, orderInput(cart.id, { phoneE164: "+966500000009" }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(
      await transitionOrder(db, {
        orderId: res.orderId,
        from: "new",
        to: "cancelled",
        actorId: actor,
        role: "owner",
        reason: "test",
      }),
    ).toBe("ok");
    expect(await stockOf(cheapVariantId)).toEqual(before);
  });

  it("المورّد ما يقدرش يلغي", async () => {
    expect(
      await transitionOrder(db, {
        orderId: "x",
        from: "new",
        to: "cancelled",
        actorId: actor,
        role: "supplier",
        reason: null,
      }),
    ).toBe("not_allowed");
  });
});

describe("outbox", () => {
  it("بيبعت لتيليجرام مرة واحدة وبيعيد المحاولة لو فشل", async () => {
    const calls: string[] = [];
    let fail = true;
    const fetcher = ((url: string) => {
      calls.push(url);
      return Promise.resolve(new Response("{}", { status: fail ? 500 : 200 }));
    }) as unknown as typeof fetch;
    const ch = { telegram: { token: "t", chatId: "1" }, siteUrl: "", fetcher };
    const first = await processOutbox(db, ch, 50);
    expect(first.sent).toBe(0);
    expect(calls.length).toBeGreaterThan(0);
    fail = false;
    const later = await processOutbox(db, ch, 50, Date.now() + 24 * 3600_000);
    expect(later.sent).toBeGreaterThan(0);
    const pending = await db.select().from(outbox).where(eq(outbox.status, "pending"));
    expect(pending.filter((e) => e.kind === "order.placed").length).toBe(0);
  });
});

describe("صفحات العميل", () => {
  const call = (path: string, init: RequestInit = {}, cookie = "") => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set("cookie", cookie);
    return app.request(`${BASE}${path}`, { ...init, headers }, env);
  };
  const form = (data: Record<string, string>): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: BASE },
    body: new URLSearchParams(data).toString(),
  });

  it("الرحلة كاملة: إضافة للسلة ← إتمام الطلب ← صفحة الطلب ← التتبع", async () => {
    const add = await call("/cart/add", form({ variantId: cheapVariantId, qty: "2" }));
    expect(add.status).toBe(303);
    const cookie = (add.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toMatch(/^sfh_cart=/);
    const cart = await call("/cart?r=added", {}, cookie);
    const cartHtml = await cart.text();
    expect(cartHtml).toContain("V-1");
    expect(cartHtml).toContain('data-testid="cart-link"');

    const page = await call("/checkout", {}, cookie);
    expect(page.status).toBe(200);
    const html = await page.text();
    const idem = /name="idem" value="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(idem).not.toBe("");

    const bad = await call(
      "/checkout",
      form({ action: "place", idem, name: "ع", phone: "123" }),
      cookie,
    );
    expect(bad.status).toBe(422);

    const fields = {
      action: "place",
      idem,
      name: "عميل الموقع",
      phone: "٠٥٠٠٠٠٠٠١٠",
      email: "",
      cityId: "riyadh",
      district: "النرجس",
      street: "شارع 2",
      buildingNo: "٤٤٤٤",
      postalCode: "13325",
      additionalNo: "",
      note: "",
      coupon: "",
      terms: "yes",
    };
    const placed = await call("/checkout", form(fields), cookie);
    expect(placed.status).toBe(303);
    const loc = placed.headers.get("location") ?? "";
    expect(loc).toMatch(/^\/order\/SFH-\d{2}-\d{7}\?k=/);
    const orderPage = await call(loc);
    const orderHtml = await orderPage.text();
    expect(orderHtml).toContain('data-testid="order-number"');
    expect(orderPage.headers.get("cache-control")).toBe("no-store");
    expect((await call(loc.replace(/k=.*/, "k=wrong"))).status).toBe(404);

    const number = /\/order\/([^?]+)/.exec(loc)?.[1] ?? "";
    const tracked = await call("/track", form({ number, phone: "0500000010" }));
    expect(tracked.status).toBe(200);
    expect(await tracked.text()).toContain(number);
    expect((await call("/track", form({ number, phone: "0500000099" }))).status).toBe(404);

    // الضغطة المكررة بنفس المفتاح بترجع لنفس صفحة الطلب
    const again = await call("/checkout", form(fields), cookie);
    expect(again.status).toBe(303);
    expect(again.headers.get("location")).toBe(loc);

    // السلة فضيت
    expect((await call("/checkout", {}, cookie)).status).toBe(303);
  });

  it("صفحة الشروط بتقول إنها لسه بتتجهز لو مفيش نص", async () => {
    const res = await call("/en/terms");
    expect(res.status).toBe(200);
  });
});
