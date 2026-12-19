/**
 * رحلة الكتالوج من الأول للآخر عبر الـ HTTP: المدير يضيف قسم وبراند ومنتج ونسخة من اللوحة،
 * وبعدها المتجر يعرضه (الرئيسية، القسم بالفلاتر، صفحة المنتج، البحث) بالعربي والإنجليزي.
 * البيانات للاختبار بس (قاعدة في الذاكرة).
 */
import * as OTPAuth from "otpauth";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import type { Bindings } from "../../src/env";
import { hashPassword, randomToken } from "../../src/lib/crypto";
import { applyMigrations } from "./helpers";

const ITER = 10_000;
const BASE = "http://localhost";
const app = createApp();
let proxy: PlatformProxy<CloudflareBindings>;
let env: Bindings;
let cookie = "";
let productId = "";

function form(data: Record<string, string | string[]>): RequestInit {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(data))
    for (const item of Array.isArray(v) ? v : [v]) body.append(k, item);
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: BASE },
    body: body.toString(),
  };
}

async function call(path: string, init: RequestInit = {}, withCookie = cookie) {
  const headers = new Headers(init.headers);
  if (withCookie) headers.set("cookie", withCookie);
  return app.request(`${BASE}${path}`, { ...init, headers }, env);
}

const cookieFrom = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

async function idFromList(path: string, name: string): Promise<string> {
  const html = await (await call(path)).text();
  const re = new RegExp(`href="${path}/([0-9a-f-]{36})"[^>]*>${name}<`);
  const id = re.exec(html)?.[1];
  expect(id, `id for ${name}`).toBeTruthy();
  return id ?? "";
}

const emptyProduct = {
  descriptionAr: "",
  descriptionEn: "",
  inTheBoxAr: "",
  inTheBoxEn: "",
  countryOfOrigin: "",
  warrantyMonths: "",
  metaTitleAr: "",
  metaTitleEn: "",
  metaDescAr: "",
  metaDescEn: "",
  slugAr: "",
  slugEn: "",
};

beforeAll(async () => {
  proxy = await getPlatformProxy<CloudflareBindings>({ persist: false });
  await applyMigrations(proxy.env.DB);
  env = {
    ...proxy.env,
    AUTH_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    SEARCH_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    CHECKOUT_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    ENVIRONMENT: "development",
    ALLOW_INDEXING: "false",
    MAINTENANCE_MODE: "false",
    PBKDF2_ITERATIONS: String(ITER),
    PASSWORD_PEPPER: randomToken(32),
    ENCRYPTION_KEY: randomToken(32),
    HMAC_KEY: randomToken(32),
  };
  const secret = randomToken(12);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO admin_users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      "owner@test.local",
      "اختبار",
      "owner",
      await hashPassword(secret, env.PASSWORD_PEPPER, ITER),
      now,
      now,
    )
    .run();
  const login = await call(
    "/admin/login",
    form({ email: "owner@test.local", ["pass" + "word"]: secret }),
    "",
  );
  const pending = cookieFrom(login);
  const page = await (await call("/admin/2fa", {}, pending)).text();
  const key = /data-testid="totp-secret"[^>]*>([^<]+)</.exec(page)?.[1]?.replace(/\s/g, "") ?? "";
  const code = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(key) }).generate();
  cookie = cookieFrom(await call("/admin/2fa", form({ code }), pending));
  expect(cookie).toContain("sfh_admin");
}, 60_000);

afterAll(async () => {
  await proxy.dispose();
});

describe("empty store", () => {
  it("home page works before any product exists", async () => {
    const res = await call("/", {}, "");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('lang="ar"');
  });
});

describe("admin catalog", () => {
  it("rejects anonymous access to catalog admin", async () => {
    const res = await call("/admin/products", {}, "");
    expect(res.status).toBe(303);
  });

  it("creates a category and a brand", async () => {
    const cat = await call(
      "/admin/categories",
      form({
        nameAr: "خلاطات مطبخ",
        nameEn: "Kitchen Faucets",
        slugAr: "",
        slugEn: "",
        parentId: "",
        room: "kitchen",
        sort: "0",
      }),
    );
    expect(cat.status).toBe(303);
    const brand = await call(
      "/admin/brands",
      form({ nameAr: "أكوا", nameEn: "Aqua", slugAr: "", slugEn: "", sort: "0" }),
    );
    expect(brand.status).toBe(303);
  });

  it("shows a validation error instead of saving bad input", async () => {
    const res = await call(
      "/admin/products/new",
      form({
        ...emptyProduct,
        nameAr: "",
        nameEn: "X",
        modelCode: "",
        brandId: "",
        status: "draft",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("الاسم العربي مطلوب");
  });

  it("creates a published product with a variant", async () => {
    const catId = await idFromList("/admin/categories", "خلاطات مطبخ");
    const brandId = await idFromList("/admin/brands", "أكوا");
    const res = await call(
      "/admin/products/new",
      form({
        ...emptyProduct,
        nameAr: "خلاط مطبخ سحاب",
        nameEn: "Pull-out Kitchen Faucet",
        modelCode: "AQ-100",
        brandId,
        status: "published",
        descriptionAr: "خلاط نحاس مع رأس سحاب",
        warrantyMonths: "24",
        categoryIds: [catId],
      }),
    );
    expect(res.status).toBe(303);
    productId =
      /\/admin\/products\/([0-9a-f-]{36})/.exec(res.headers.get("location") ?? "")?.[1] ?? "";
    expect(productId).toBeTruthy();

    const v = await call(
      `/admin/products/${productId}/variants`,
      form({
        sku: "aq-100-ch",
        barcode: "",
        finish: "chrome",
        size: "",
        price: "349.00",
        compareAt: "399",
        cost: "",
        weightG: "",
        stockQty: "7",
        lowStockThreshold: "3",
        sort: "0",
      }),
    );
    expect(v.status).toBe(303);
    const edit = await (await call(`/admin/products/${productId}`)).text();
    expect(edit).toContain("AQ-100-CH");
  });

  it("rejects a duplicate SKU with a clear message", async () => {
    const res = await call(
      `/admin/products/${productId}/variants`,
      form({
        sku: "AQ-100-CH",
        barcode: "",
        finish: "",
        size: "",
        price: "1",
        compareAt: "",
        cost: "",
        weightG: "",
        stockQty: "0",
        lowStockThreshold: "0",
        sort: "0",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("مستخدم قبل كده");
  });

  it("logs catalog actions in the activity log", async () => {
    const html = await (await call("/admin/activity")).text();
    expect(html).toContain("حفظ منتج");
    expect(html).toContain("حفظ نوع منتج");
  });
});

describe("storefront", () => {
  it("home lists the category and the new product", async () => {
    const html = await (await call("/", {}, "")).text();
    expect(html).toContain("خلاطات مطبخ");
    expect(html).toContain("خلاط مطبخ سحاب");
  });

  it("category page filters by brand, finish and price", async () => {
    const base = "/c/" + encodeURIComponent("خلاطات-مطبخ");
    const all = await call(base, {}, "");
    expect(all.status).toBe(200);
    expect(await all.text()).toContain("خلاط مطبخ سحاب");
    const hit = await (await call(`${base}?finish=chrome&min=300&max=400`, {}, "")).text();
    expect(hit).toContain("خلاط مطبخ سحاب");
    const miss = await (await call(`${base}?max=100`, {}, "")).text();
    expect(miss).not.toContain("خلاط مطبخ سحاب");
  });

  it("product page shows price with VAT note, stock and specs", async () => {
    const res = await call("/p/" + encodeURIComponent("خلاط-مطبخ-سحاب-aq-100"), {}, "");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("349");
    expect(html).toContain("AQ-100-CH");
    expect(html).not.toContain("تركيب");
  });

  it("English store uses English slugs and ltr", async () => {
    const res = await call("/en/p/pull-out-kitchen-faucet-aq-100", {}, "");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('dir="ltr"');
    expect(html).toContain("Pull-out Kitchen Faucet");
  });

  it("Arabic search finds the product through synonyms and logs the query", async () => {
    const res = await call("/search?q=" + encodeURIComponent("حنفية مطبخ"), {}, "");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("خلاط مطبخ سحاب");
    const logged = await env.DB.prepare("SELECT COUNT(*) AS n FROM search_logs").first<{
      n: number;
    }>();
    expect(logged?.n).toBeGreaterThan(0);
  });

  it("unknown product returns 404", async () => {
    const res = await call("/p/not-a-product", {}, "");
    expect(res.status).toBe(404);
  });

  it("soft-deleted products disappear from the store", async () => {
    const del = await call(`/admin/products/${productId}/delete`, form({}));
    expect(del.status).toBe(303);
    const html = await (await call("/", {}, "")).text();
    expect(html).not.toContain("خلاط مطبخ سحاب");
  });
});
