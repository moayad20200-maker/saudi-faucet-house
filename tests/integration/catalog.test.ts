/**
 * الكتالوج على D1 حقيقية في الذاكرة: الأعمدة المحسوبة، والفلاتر، والبحث العربي بالمرادفات، والظهور.
 * البيانات هنا للاختبار بس (قاعدة في الذاكرة بتتمسح بعد التشغيل).
 */
import { eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { productVariants } from "../../src/db/catalog";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getProductPage,
  listFacets,
  listProducts,
  rebuildSearchIndex,
  saveBrand,
  saveCategory,
  saveProduct,
  saveVariant,
  searchProductIds,
  searchProducts,
  SEARCH_LIMIT,
  StockConflictError,
  softDeleteProduct,
  type ProductInput,
} from "../../src/modules/catalog/service";
import { applyMigrations } from "./helpers";

let proxy: PlatformProxy<CloudflareBindings>;
let db: DrizzleD1Database & { $client: D1Database };
const actor = "test-actor";
const ids: Record<string, string> = {};

function product(over: Partial<ProductInput>): ProductInput {
  return {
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
  };
}

const variant = (sku: string, price: number, extra: Record<string, unknown> = {}) => ({
  sku,
  barcode: null,
  finish: null,
  size: null,
  mountType: null,
  priceHalalas: price,
  compareAtHalalas: null,
  costHalalas: null,
  weightG: null,
  stockQty: 0,
  lowStockThreshold: 3,
  sort: 0,
  ...extra,
});

beforeAll(async () => {
  proxy = await getPlatformProxy<CloudflareBindings>({ persist: false });
  await applyMigrations(proxy.env.DB);
  db = drizzle(proxy.env.DB);
  // price_history.changed_by مربوط بحساب إدارة حقيقي
  await proxy.env.DB.prepare(
    "INSERT INTO admin_users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, 'a@test.local', 'اختبار', 'owner', 'x', 0, 0)",
  )
    .bind(actor)
    .run();

  ids.brand = await saveBrand(db, null, {
    nameAr: "جروهي",
    nameEn: "Grohe",
    slugAr: "جروهي",
    slugEn: "grohe",
    sort: 0,
    pageContentAr: null,
    pageContentEn: null,
  });
  const cat = { room: null, sort: 0, descriptionAr: null, descriptionEn: null };
  ids.kitchen = await saveCategory(db, null, {
    ...cat,
    parentId: null,
    nameAr: "خلاطات مطبخ",
    nameEn: "Kitchen faucets",
    slugAr: "خلاطات-مطبخ",
    slugEn: "kitchen-faucets",
  });
  ids.pullout = await saveCategory(db, null, {
    ...cat,
    parentId: ids.kitchen,
    nameAr: "خلاطات بدش سحب",
    nameEn: "Pull-out faucets",
    slugAr: "خلاطات-سحب",
    slugEn: "pull-out",
  });

  ids.p1 = await saveProduct(
    db,
    null,
    product({
      brandId: ids.brand,
      modelCode: "GR-100",
      nameAr: "خلاط مطبخ بذراع واحد",
      nameEn: "Single lever kitchen mixer",
      slugAr: "خلاط-مطبخ-gr-100",
      slugEn: "kitchen-mixer-gr-100",
    }),
    [ids.pullout],
    [
      {
        attributeId: "attr_material",
        valueKey: "brass",
        valueAr: "نحاس",
        valueEn: "Brass",
        valueNum: null,
      },
    ],
  );
  await saveVariant(
    db,
    ids.p1,
    null,
    variant("GR-100-CH", 64900, { finish: "chrome", stockQty: 5, compareAtHalalas: 79900 }),
    actor,
  );
  await saveVariant(
    db,
    ids.p1,
    null,
    variant("GR-100-BK", 72900, { finish: "matte_black" }),
    actor,
  );

  ids.p2 = await saveProduct(
    db,
    null,
    product({
      modelCode: "SH-7",
      nameAr: "شطاف حمام",
      nameEn: "Bidet sprayer",
      slugAr: "شطاف-sh-7",
      slugEn: "bidet-sh-7",
    }),
    [],
    [],
  );
  await saveVariant(
    db,
    ids.p2,
    null,
    variant("SH-7-GD", 15000, { finish: "gold", stockQty: 2 }),
    actor,
  );

  ids.draft = await saveProduct(
    db,
    null,
    product({
      status: "draft",
      modelCode: "DR-1",
      nameAr: "خلاط مسودة",
      nameEn: "Draft",
      slugAr: "مسودة",
      slugEn: "draft",
    }),
    [ids.kitchen],
    [],
  );
  await saveVariant(db, ids.draft, null, variant("DR-1", 1000, { stockQty: 1 }), actor);
}, 60_000);

afterAll(async () => {
  await proxy.dispose();
});

describe("catalog", () => {
  it("computes derived columns (min price, max discount, in stock)", async () => {
    const page = await getProductPage(db, "kitchen-mixer-gr-100");
    expect(page?.product.minPriceHalalas).toBe(64900);
    expect(page?.product.maxDiscountBp).toBe(1877); // (799-649)/799 = 18.77%
    expect(page?.product.inStock).toBe(true);
    expect(page?.variants.map((v) => v.sku)).toEqual(["GR-100-CH", "GR-100-BK"]);
    expect(page?.specs[0]?.valueAr).toBe("نحاس");
    expect(page?.category?.slugEn).toBe("pull-out");
  });

  it("finds the product page by Arabic or English slug, but never a draft", async () => {
    expect(await getProductPage(db, "خلاط-مطبخ-gr-100")).not.toBeNull();
    expect(await getProductPage(db, "draft")).toBeNull();
  });

  it("lists a parent category including its sub-categories, without drafts", async () => {
    const res = await listProducts(db, { categoryIds: [ids.kitchen ?? "", ids.pullout ?? ""] });
    expect(res.items.map((i) => i.product.id)).toEqual([ids.p1]);
    expect(res.items[0]?.brand?.nameEn).toBe("Grohe");
  });

  it("filters by finish, price, stock, brand and spec", async () => {
    const pick = async (f: Parameters<typeof listProducts>[1]) =>
      (await listProducts(db, f)).items.map((i) => i.product.id).sort();
    expect(await pick({ finishes: ["gold"] })).toEqual([ids.p2]);
    expect(await pick({ priceMax: 20000 })).toEqual([ids.p2]);
    expect(await pick({ priceMin: 60000 })).toEqual([ids.p1]);
    expect(await pick({ brandIds: [ids.brand ?? ""] })).toEqual([ids.p1]);
    expect(await pick({ specs: { material: ["brass"] } })).toEqual([ids.p1]);
    expect((await pick({ inStock: true })).length).toBe(2);
  });

  it("sorts by price", async () => {
    const res = await listProducts(db, { sort: "price_asc" });
    expect(res.items.map((i) => i.product.id)).toEqual([ids.p2, ids.p1]);
    expect(res.total).toBe(2);
  });

  it("builds facets from what is actually in the category", async () => {
    const f = await listFacets(db, [ids.kitchen ?? "", ids.pullout ?? ""]);
    expect(f.brands.map((b) => b.nameEn)).toEqual(["Grohe"]);
    expect(f.finishes).toEqual(["chrome", "matte_black"]);
    expect(f.specs[0]?.values.map((v) => v.key)).toEqual(["brass"]);
    expect([f.priceMin, f.priceMax]).toEqual([64900, 64900]);
  });

  it("searches Arabic with normalization, synonyms, SKUs and partial words", async () => {
    expect(await searchProductIds(db, "خلاط")).toEqual([ids.p1]);
    expect(await searchProductIds(db, "حنفية مطبخ")).toEqual([ids.p1]); // مرادف + ة→ه
    expect(await searchProductIds(db, "خلّاط")).toEqual([ids.p1]); // تشكيل
    expect(await searchProductIds(db, "gr-100-bk")).toEqual([ids.p1]); // SKU
    expect(await searchProductIds(db, "جروه")).toEqual([ids.p1]); // جزء من اسم البراند
    expect(await searchProductIds(db, "شطافة")).toEqual([ids.p2]);
    expect(await searchProductIds(db, "مسودة")).toEqual([]); // المسودة مش ظاهرة
    expect(await searchProductIds(db, "ب")).toEqual([]); // حرف واحد بيتجاهل
    expect(await searchProductIds(db, "شط")).toEqual([ids.p2]); // حرفين: LIKE
    expect(await searchProductIds(db, `"' OR 1=1 --`)).toEqual([]); // مفيش حقن في MATCH
  });

  it("records price history and manual stock movements", async () => {
    const page = await getProductPage(db, "bidet-sh-7");
    const v = page?.variants[0];
    if (!v) throw new Error("missing variant");
    await saveVariant(
      db,
      ids.p2 ?? "",
      v.id,
      { ...variant("SH-7-GD", 14000, { finish: "gold" }), stockQty: 0 },
      actor,
    );
    const hist = await proxy.env.DB.prepare(
      "SELECT price_halalas FROM price_history WHERE variant_id = ? ORDER BY id",
    )
      .bind(v.id)
      .all<{ price_halalas: number }>();
    expect(hist.results.map((r) => r.price_halalas)).toEqual([15000, 14000]);
    const moves = await proxy.env.DB.prepare(
      "SELECT delta FROM inventory_movements WHERE variant_id = ? ORDER BY id",
    )
      .bind(v.id)
      .all<{ delta: number }>();
    expect(moves.results.map((r) => r.delta)).toEqual([2, -2]);
    expect((await getProductPage(db, "bidet-sh-7"))?.product.inStock).toBe(false);
  });

  it("soft delete hides the product and removes it from search; the index can be rebuilt", async () => {
    await softDeleteProduct(db, ids.p2 ?? "");
    expect(await getProductPage(db, "bidet-sh-7")).toBeNull();
    expect(await searchProductIds(db, "شطاف")).toEqual([]);
    expect(await rebuildSearchIndex(db)).toBe(2); // p1 + المسودة (الظهور بيتحدد وقت البحث)
    expect(await searchProductIds(db, "خلاط")).toEqual([ids.p1]);
  });

  it("rejects a duplicate SKU", async () => {
    await expect(
      saveVariant(db, ids.p1 ?? "", null, variant("GR-100-CH", 100), actor),
    ).rejects.toThrow();
  });
});

describe("search at scale (review 1b #1)", () => {
  it("does not crash when more than 100 products match, with or without sorting", async () => {
    for (let i = 0; i < 110; i++) {
      const id = await saveProduct(
        db,
        null,
        product({
          modelCode: `BULK-${String(i)}`,
          nameAr: "خلاط اختبار الحجم",
          nameEn: "Scale test mixer",
          slugAr: `bulk-ar-${String(i)}`,
          slugEn: `bulk-en-${String(i)}`,
        }),
        [],
        [],
      );
      await saveVariant(db, id, null, variant(`BULK-${String(i)}-CH`, 1000 + i), actor);
    }
    const relevance = await searchProducts(db, "اختبار الحجم", undefined, 2);
    expect(relevance.total).toBe(SEARCH_LIMIT);
    expect(relevance.items).toHaveLength(24);
    const sorted = await searchProducts(db, "اختبار الحجم", "price_asc", 1);
    expect(sorted.items[0]?.product.modelCode).toBe("BULK-0");
  }, 60_000);

  it("stock edits are rejected when stock changed since the form was opened", async () => {
    const [v] = await db.select().from(productVariants).where(eq(productVariants.sku, "BULK-1-CH"));
    await expect(
      saveVariant(
        db,
        v?.productId ?? "",
        v?.id ?? "",
        variant("BULK-1-CH", 1001, { stockQty: 9 }),
        actor,
        3,
      ),
    ).rejects.toBeInstanceOf(StockConflictError);
  });
});
