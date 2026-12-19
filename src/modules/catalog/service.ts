/**
 * ملاحظة: db.batch بتاع drizzle بيلخبط الأعمدة لما جدولين في join عندهم نفس اسم العمود (id, name_ar)،
 * فالاستعلامات اللي فيها join بتتعمل بـ Promise.all، و batch للكتابة بس.
 * خدمة الكتالوج: قراءة المتجر (قوائم بفلاتر، صفحة منتج، بحث) وكتابة الإدارة.
 * الأعمدة المحسوبة في products (أقل سعر، أعلى خصم، متوفر، نص البحث) بتتحدث في refreshProduct
 * بعد أي تعديل، عشان صفحات القوائم تقرا من جدول واحد.
 */
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
  brands,
  categories,
  FINISHES,
  inventoryMovements,
  priceHistory,
  productCategories,
  productRelations,
  products,
  productSpecs,
  productVariants,
  searchLogs,
  searchSynonyms,
  specAttributes,
  type Finish,
} from "../../db/catalog";
import { normalizeArabic } from "../../lib/arabic-normalize";
import { buildSearchPlan, discountBp, searchTokens } from "./text";

type Db = DrizzleD1Database & { $client: D1Database };
export type Product = typeof products.$inferSelect;
export type Variant = typeof productVariants.$inferSelect;
export type Brand = typeof brands.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type SpecAttribute = typeof specAttributes.$inferSelect;

export const PAGE_SIZE = 24;
export const SORTS = ["newest", "price_asc", "price_desc", "best_selling", "discount"] as const;
export type Sort = (typeof SORTS)[number];

/** منتج ظاهر للعميل: منشور، مش ممسوح، ووقت النشر المجدول جه. */
export function visibleProducts(now: number): SQL {
  return and(
    eq(products.status, "published"),
    isNull(products.deletedAt),
    or(isNull(products.publishAt), lte(products.publishAt, now)),
    // منتج من غير أي نوع (مفيش سعر) ما يظهرش حتى لو منشور (مراجعة 1ب #13).
    isNotNull(products.minPriceHalalas),
  ) as SQL;
}

// ───────────────────────── الأقسام والبراندات ─────────────────────────

export function listCategories(db: Db): Promise<Category[]> {
  return db
    .select()
    .from(categories)
    .where(isNull(categories.deletedAt))
    .orderBy(asc(categories.sort), asc(categories.nameAr));
}

export function listBrands(db: Db): Promise<Brand[]> {
  return db
    .select()
    .from(brands)
    .where(isNull(brands.deletedAt))
    .orderBy(asc(brands.sort), asc(brands.nameAr));
}

/** القسم وكل الأقسام اللي تحته (عشان "خلاطات مطبخ" تعرض منتجات الأقسام الفرعية). */
export function descendantIds(all: readonly Category[], rootId: string): string[] {
  const ids = [rootId];
  for (let i = 0; i < ids.length; i++) {
    for (const c of all) if (c.parentId === ids[i] && !ids.includes(c.id)) ids.push(c.id);
  }
  return ids;
}

export function findBySlug<T extends { slugAr: string; slugEn: string }>(
  rows: readonly T[],
  slug: string,
): T | undefined {
  return rows.find((r) => r.slugAr === slug || r.slugEn === slug);
}

// ───────────────────────── قوائم المتجر ─────────────────────────

export interface ListFilters {
  categoryIds?: readonly string[];
  brandIds?: readonly string[];
  finishes?: readonly Finish[];
  priceMin?: number;
  priceMax?: number;
  inStock?: boolean;
  /** key المواصفة ← قيم value_key المختارة */
  specs?: Readonly<Record<string, readonly string[]>>;
  productIds?: readonly string[];
  sort?: Sort;
  page?: number;
}

function filterConditions(f: ListFilters, now: number, attrs: readonly SpecAttribute[]): SQL[] {
  const conds: SQL[] = [visibleProducts(now)];
  if (f.productIds) conds.push(inArray(products.id, [...f.productIds]));
  if (f.categoryIds?.length) {
    conds.push(
      inArray(
        products.id,
        // subquery بدل join عشان المنتج ما يتكررش لو في أكتر من قسم
        sql`(SELECT ${productCategories.productId} FROM ${productCategories} WHERE ${inArray(productCategories.categoryId, [...f.categoryIds])})`,
      ),
    );
  }
  if (f.brandIds?.length) conds.push(inArray(products.brandId, [...f.brandIds]));
  if (f.priceMin !== undefined) conds.push(gte(products.minPriceHalalas, f.priceMin));
  if (f.priceMax !== undefined) conds.push(lte(products.minPriceHalalas, f.priceMax));
  if (f.inStock) conds.push(eq(products.inStock, true));
  if (f.finishes?.length) {
    conds.push(
      sql`EXISTS (SELECT 1 FROM ${productVariants} WHERE ${productVariants.productId} = ${products.id} AND ${productVariants.deletedAt} IS NULL AND ${inArray(productVariants.finish, [...f.finishes])})`,
    );
  }
  for (const [key, values] of Object.entries(f.specs ?? {})) {
    const attr = attrs.find((a) => a.key === key && a.filterable);
    if (!attr || values.length === 0) continue;
    conds.push(
      sql`EXISTS (SELECT 1 FROM ${productSpecs} WHERE ${productSpecs.productId} = ${products.id} AND ${productSpecs.attributeId} = ${attr.id} AND ${inArray(productSpecs.valueKey, [...values])})`,
    );
  }
  return conds;
}

const ORDER: Record<Sort, SQL[]> = {
  newest: [desc(products.createdAt)],
  price_asc: [asc(products.minPriceHalalas), desc(products.createdAt)],
  price_desc: [desc(products.minPriceHalalas), desc(products.createdAt)],
  best_selling: [desc(products.salesCount), desc(products.createdAt)],
  discount: [desc(products.maxDiscountBp), desc(products.createdAt)],
};

export interface ListedProduct {
  product: Product;
  brand: Brand | null;
}

export async function listProducts(
  db: Db,
  f: ListFilters,
  now = Date.now(),
): Promise<{ items: ListedProduct[]; total: number; page: number; pages: number }> {
  const attrs = f.specs ? await db.select().from(specAttributes) : [];
  const where = and(...filterConditions(f, now, attrs));
  const page = Math.max(1, Math.floor(f.page ?? 1));
  const [rows, counted] = await Promise.all([
    db
      .select({ product: products, brand: brands })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(where)
      .orderBy(...ORDER[f.sort ?? "newest"])
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db
      .select({ n: sql<number>`count(*)` })
      .from(products)
      .where(where),
  ]);
  const total = counted[0]?.n ?? 0;
  return { items: rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** خيارات الفلاتر المتاحة داخل مجموعة منتجات (قسم مثلاً): البراندات والتشطيبات والمواصفات. */
export async function listFacets(
  db: Db,
  categoryIds: readonly string[] | undefined,
  now = Date.now(),
) {
  const base = and(...filterConditions(categoryIds ? { categoryIds } : {}, now, []));
  const ids = sql`(SELECT ${products.id} FROM ${products} WHERE ${base})`;
  const [brandRows, finishRows, specRows, range] = await db.batch([
    db
      .selectDistinct({ brand: brands })
      .from(brands)
      .innerJoin(products, eq(products.brandId, brands.id))
      .where(and(inArray(products.id, ids), isNull(brands.deletedAt)))
      .orderBy(asc(brands.sort), asc(brands.nameAr)),
    db
      .selectDistinct({ finish: productVariants.finish })
      .from(productVariants)
      .where(and(inArray(productVariants.productId, ids), isNull(productVariants.deletedAt))),
    db
      .selectDistinct({
        attr: specAttributes,
        valueKey: productSpecs.valueKey,
        valueAr: productSpecs.valueAr,
        valueEn: productSpecs.valueEn,
      })
      .from(productSpecs)
      .innerJoin(specAttributes, eq(specAttributes.id, productSpecs.attributeId))
      .where(
        and(
          inArray(productSpecs.productId, ids),
          eq(specAttributes.filterable, true),
          sql`${productSpecs.valueKey} IS NOT NULL`,
        ),
      )
      .orderBy(asc(specAttributes.sort), asc(productSpecs.valueAr)),
    db
      .select({
        min: sql<number | null>`min(${products.minPriceHalalas})`,
        max: sql<number | null>`max(${products.minPriceHalalas})`,
      })
      .from(products)
      .where(base),
  ]);
  const specs = new Map<
    string,
    { attr: SpecAttribute; values: { key: string; ar: string; en: string }[] }
  >();
  for (const r of specRows) {
    if (!r.valueKey) continue;
    const group = specs.get(r.attr.key) ?? { attr: r.attr, values: [] };
    if (!group.values.some((v) => v.key === r.valueKey)) {
      group.values.push({
        key: r.valueKey,
        ar: r.valueAr ?? r.valueKey,
        en: r.valueEn ?? r.valueKey,
      });
    }
    specs.set(r.attr.key, group);
  }
  const finishes = FINISHES.filter((f) => finishRows.some((r) => r.finish === f));
  return {
    brands: brandRows.map((r) => r.brand),
    finishes,
    specs: [...specs.values()],
    priceMin: range[0]?.min ?? null,
    priceMax: range[0]?.max ?? null,
  };
}

// ───────────────────────── صفحة المنتج ─────────────────────────

export interface ProductPage {
  product: Product;
  brand: Brand | null;
  variants: Variant[];
  specs: {
    attr: SpecAttribute;
    valueAr: string | null;
    valueEn: string | null;
    valueNum: number | null;
  }[];
  category: Category | null;
  related: { type: string; item: ListedProduct }[];
}

export async function getProductPage(
  db: Db,
  slug: string,
  now = Date.now(),
): Promise<ProductPage | null> {
  const [row] = await db
    .select({ product: products, brand: brands })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(and(visibleProducts(now), or(eq(products.slugAr, slug), eq(products.slugEn, slug))))
    .limit(1);
  if (!row) return null;
  const id = row.product.id;
  const [variants, specs, cats, related] = await Promise.all([
    db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.productId, id), isNull(productVariants.deletedAt)))
      .orderBy(asc(productVariants.sort), asc(productVariants.priceHalalas)),
    db
      .select({
        attr: specAttributes,
        valueAr: productSpecs.valueAr,
        valueEn: productSpecs.valueEn,
        valueNum: productSpecs.valueNum,
      })
      .from(productSpecs)
      .innerJoin(specAttributes, eq(specAttributes.id, productSpecs.attributeId))
      .where(eq(productSpecs.productId, id))
      .orderBy(asc(specAttributes.sort)),
    db
      .select({ category: categories })
      .from(productCategories)
      .innerJoin(categories, eq(categories.id, productCategories.categoryId))
      .where(and(eq(productCategories.productId, id), isNull(categories.deletedAt)))
      .orderBy(asc(categories.sort))
      .limit(1),
    db
      .select({ type: productRelations.type, product: products, brand: brands })
      .from(productRelations)
      .innerJoin(products, eq(products.id, productRelations.toProductId))
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(and(eq(productRelations.fromProductId, id), visibleProducts(now)))
      .orderBy(asc(productRelations.sort))
      .limit(12),
  ]);
  return {
    ...row,
    variants,
    specs,
    category: cats[0]?.category ?? null,
    related: related.map((r) => ({ type: r.type, item: { product: r.product, brand: r.brand } })),
  };
}

// ───────────────────────── البحث ─────────────────────────

async function synonymLookup(db: Db, tokens: readonly string[]) {
  if (tokens.length === 0) return () => [];
  const rows = await db
    .select({ token: sql<string>`src.term_norm`, term: searchSynonyms.termNorm })
    .from(searchSynonyms)
    .innerJoin(
      sql`${searchSynonyms} AS src`,
      sql`src.group_id = ${searchSynonyms.groupId} AND ${inArray(sql`src.term_norm`, [...tokens])}`,
    );
  return (token: string) => rows.filter((r) => r.token === token).map((r) => r.term);
}

/**
 * أقصى عدد نتايج للبحث. D1 بيرفض أكتر من 100 parameter في الاستعلام الواحد،
 * والـ IDs دي بتتبعت لـ listProducts مع فلاتر تانية، فبنقف عند 80 (الأكثر صلة).
 */
export const SEARCH_LIMIT = 80;

/** البحث: FTS5 (trigram) + المرادفات، والكلمات القصيرة بـ LIKE. بيرجّع IDs مترتبة بالصلة. */
export async function searchProductIds(db: Db, query: string, now = Date.now()): Promise<string[]> {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  const plan = buildSearchPlan(tokens, await synonymLookup(db, tokens));
  if (plan.match === null && plan.short.length === 0) return [];
  const shortConds = plan.short.map((s) =>
    like(products.searchText, `%${s.replace(/[%_]/g, "")}%`),
  );
  if (plan.match === null) {
    const rows = await db
      .select({ id: products.id })
      .from(products)
      .where(and(visibleProducts(now), ...shortConds))
      .orderBy(desc(products.salesCount))
      .limit(SEARCH_LIMIT);
    return rows.map((r) => r.id);
  }
  const rows = await db.all<{ id: string }>(sql`
    SELECT ${products.id} AS id FROM search_index
    JOIN ${products} ON ${products.id} = search_index.product_id
    WHERE search_index MATCH ${plan.match} AND ${and(visibleProducts(now), ...shortConds)}
    ORDER BY bm25(search_index), ${products.salesCount} DESC
    LIMIT ${SEARCH_LIMIT}`);
  return rows.map((r) => r.id);
}

export async function searchProducts(db: Db, query: string, sort: Sort | undefined, page: number) {
  const ids = await searchProductIds(db, query);
  if (ids.length === 0) return { items: [], total: 0, page: 1, pages: 1 };
  if (sort) return listProducts(db, { productIds: ids, sort, page });
  // الترتيب الافتراضي = الصلة (ترتيب FTS)، والصفحات بتتقسم هنا.
  const pages = Math.max(1, Math.ceil(ids.length / PAGE_SIZE));
  const current = Math.min(Math.max(1, page), pages);
  const slice = await listProducts(db, {
    productIds: ids.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE),
  });
  const order = new Map(ids.map((id, i) => [id, i]));
  slice.items.sort((a, b) => (order.get(a.product.id) ?? 0) - (order.get(b.product.id) ?? 0));
  return { items: slice.items, total: ids.length, page: current, pages };
}

/** بيتسجل عند إرسال البحث بس (مش مع كل حرف) عشان حصة الكتابة (03-review §14). */
export async function logSearch(db: Db, query: string, resultsCount: number, locale: string) {
  // أي رقم طويل (ممكن يكون جوال) بيتشال قبل التسجيل.
  const queryNorm = normalizeArabic(query)
    .replace(/\d{6,}/g, "#")
    .slice(0, 120);
  if (!queryNorm) return;
  await db.insert(searchLogs).values({ queryNorm, resultsCount, locale, createdAt: Date.now() });
}

// ───────────────────────── الأعمدة المحسوبة + فهرس البحث ─────────────────────────

export async function refreshProduct(db: Db, productId: string): Promise<void> {
  await refreshWhere(db, eq(products.id, productId));
}

/**
 * يحسب الأعمدة المشتقة وفهرس البحث لكل المنتجات المطابقة للشرط: 3 قراءات + batch واحد،
 * مهما كان عدد المنتجات (بدل استعلامات لكل منتج — مراجعة 1ب #5).
 */
async function refreshWhere(db: Db, cond: SQL): Promise<void> {
  const [rows, variantRows, specRows] = await Promise.all([
    db
      .select({ product: products, brand: brands })
      .from(products)
      .leftJoin(brands, eq(brands.id, products.brandId))
      .where(cond),
    db
      .select({ v: productVariants })
      .from(productVariants)
      .innerJoin(products, eq(products.id, productVariants.productId))
      .where(and(cond, isNull(productVariants.deletedAt))),
    db
      .select({ s: productSpecs })
      .from(productSpecs)
      .innerJoin(products, eq(products.id, productSpecs.productId))
      .where(cond),
  ]);
  if (rows.length === 0) return;
  const d1 = db.$client;
  const statements: D1PreparedStatement[] = [];
  for (const { product, brand } of rows) {
    const variants = variantRows.map((r) => r.v).filter((v) => v.productId === product.id);
    const specs = specRows.map((r) => r.s).filter((x) => x.productId === product.id);
    const prices = variants.map((v) => v.priceHalalas);
    const searchText = normalizeArabic(
      [
        product.nameAr,
        product.nameEn,
        product.modelCode,
        brand?.nameAr,
        brand?.nameEn,
        ...variants.flatMap((v) => [v.sku, v.barcode, v.size]),
        ...specs.flatMap((x) => [x.valueAr, x.valueEn]),
      ]
        .filter(Boolean)
        .join(" "),
    );
    const update = db
      .update(products)
      .set({
        minPriceHalalas: prices.length ? Math.min(...prices) : null,
        maxDiscountBp: Math.max(
          0,
          ...variants.map((v) => discountBp(v.priceHalalas, v.compareAtHalalas)),
        ),
        inStock: variants.some((v) => v.stockQty - v.reservedQty > 0),
        searchText,
      })
      .where(eq(products.id, product.id))
      .toSQL();
    // جدول FTS افتراضي فبنكتب له SQL مباشر؛ batch بتاع D1 = transaction واحدة.
    statements.push(
      d1.prepare(update.sql).bind(...update.params),
      d1.prepare("DELETE FROM search_index WHERE product_id = ?").bind(product.id),
    );
    if (product.deletedAt === null) {
      statements.push(
        d1
          .prepare("INSERT INTO search_index (product_id, text_norm) VALUES (?, ?)")
          .bind(product.id, searchText),
      );
    }
  }
  await d1.batch(statements);
}

/** إعادة حساب المخزون/السعر لمنتجات معيّنة (بعد طلب أو إلغاء)، على دفعات أقل من حد الـ 100 parameter. */
export async function refreshProducts(db: Db, productIds: readonly string[]): Promise<void> {
  const unique = [...new Set(productIds)];
  for (let i = 0; i < unique.length; i += 50) {
    await refreshWhere(db, inArray(products.id, unique.slice(i, i + 50)));
  }
}

/** إعادة بناء فهرس البحث كله (بعد استرجاع نسخة احتياطية مثلاً). */
export async function rebuildSearchIndex(db: Db): Promise<number> {
  // المسح والإضافة في batch واحد: لو الإضافة فشلت، الفهرس القديم يفضل (مراجعة 1ب #7).
  const d1 = db.$client;
  await d1.batch([
    d1.prepare("DELETE FROM search_index"),
    d1.prepare(
      "INSERT INTO search_index (product_id, text_norm) SELECT id, search_text FROM products WHERE deleted_at IS NULL",
    ),
  ]);
  const [r] = await db.all<{ n: number }>(sql`SELECT count(*) AS n FROM search_index`);
  return r?.n ?? 0;
}

// ───────────────────────── كتابة الإدارة ─────────────────────────

export async function adminListProducts(db: Db, opts: { q?: string; status?: string }) {
  const conds: SQL[] = [isNull(products.deletedAt)];
  if (opts.status && opts.status !== "all") conds.push(sql`${products.status} = ${opts.status}`);
  if (opts.q) {
    const q = `%${normalizeArabic(opts.q).replace(/[%_]/g, "")}%`;
    conds.push(
      or(
        like(products.searchText, q),
        like(products.modelCode, `%${opts.q.replace(/[%_]/g, "")}%`),
      ) as SQL,
    );
  }
  return db
    .select({ product: products, brand: brands })
    .from(products)
    .leftJoin(brands, eq(brands.id, products.brandId))
    .where(and(...conds))
    .orderBy(desc(products.updatedAt))
    .limit(200);
}

export async function adminGetProduct(db: Db, id: string) {
  const [product] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, id), isNull(products.deletedAt)))
    .limit(1);
  if (!product) return null;
  const [variants, specs, cats] = await db.batch([
    db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.productId, id), isNull(productVariants.deletedAt)))
      .orderBy(asc(productVariants.sort), asc(productVariants.createdAt)),
    db.select().from(productSpecs).where(eq(productSpecs.productId, id)),
    db.select().from(productCategories).where(eq(productCategories.productId, id)),
  ]);
  return { product, variants, specs, categoryIds: cats.map((c) => c.categoryId) };
}

export type ProductInput = Pick<
  Product,
  | "brandId"
  | "modelCode"
  | "nameAr"
  | "nameEn"
  | "slugAr"
  | "slugEn"
  | "descriptionAr"
  | "descriptionEn"
  | "inTheBoxAr"
  | "inTheBoxEn"
  | "countryOfOrigin"
  | "warrantyMonths"
  | "status"
  | "publishAt"
  | "metaTitleAr"
  | "metaTitleEn"
  | "metaDescAr"
  | "metaDescEn"
>;

export interface SpecInput {
  attributeId: string;
  valueAr: string | null;
  valueEn: string | null;
  valueKey: string | null;
  valueNum: number | null;
}

/** إنشاء أو تعديل منتج + أقسامه + مواصفاته في transaction واحدة (batch). */
export async function saveProduct(
  db: Db,
  id: string | null,
  input: ProductInput,
  categoryIds: readonly string[],
  specs: readonly SpecInput[],
): Promise<string> {
  const now = Date.now();
  const productId = id ?? crypto.randomUUID();
  const write = id
    ? db
        .update(products)
        .set({ ...input, updatedAt: now })
        .where(eq(products.id, id))
    : db.insert(products).values({ id: productId, ...input, createdAt: now, updatedAt: now });
  await db.batch([
    write,
    db.delete(productCategories).where(eq(productCategories.productId, productId)),
    ...categoryIds.map((categoryId) =>
      db.insert(productCategories).values({ productId, categoryId }),
    ),
    db.delete(productSpecs).where(eq(productSpecs.productId, productId)),
    ...specs.map((s) => db.insert(productSpecs).values({ productId, ...s })),
  ]);
  await refreshProduct(db, productId);
  return productId;
}

export type VariantInput = Pick<
  Variant,
  | "sku"
  | "barcode"
  | "finish"
  | "size"
  | "mountType"
  | "priceHalalas"
  | "compareAtHalalas"
  | "costHalalas"
  | "weightG"
  | "stockQty"
  | "lowStockThreshold"
  | "sort"
>;

/** إضافة/تعديل variant. تغيير السعر بيتسجل في price_history، وتغيير المخزون في inventory_movements. */
/** المخزون اتغيّر (طلب أو موظف تاني) من وقت ما الفورم اتفتح. */
export class StockConflictError extends Error {
  constructor(readonly currentStock: number) {
    super("stock conflict");
  }
}

/**
 * `expectedStockQty` = المخزون اللي المدير شافه في الفورم. لو اتغيّر في النص (طلب حجز أو موظف تاني)
 * الحفظ بيترفض بدل ما يرجّع رقم قديم (مراجعة 1ب #6).
 */
export async function saveVariant(
  db: Db,
  productId: string,
  variantId: string | null,
  input: VariantInput,
  actorId: string,
  expectedStockQty?: number,
): Promise<string> {
  const now = Date.now();
  const id = variantId ?? crypto.randomUUID();
  const [before] = variantId
    ? await db
        .select()
        .from(productVariants)
        .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, productId)))
        .limit(1)
    : [];
  if (variantId && !before) throw new Error("variant not found");
  if (before && expectedStockQty !== undefined && before.stockQty !== expectedStockQty) {
    throw new StockConflictError(before.stockQty);
  }
  if (before && input.stockQty < before.reservedQty) {
    throw new RangeError("stock below reserved");
  }
  const priceChanged =
    !before ||
    before.priceHalalas !== input.priceHalalas ||
    before.compareAtHalalas !== input.compareAtHalalas;
  const stockDelta = input.stockQty - (before?.stockQty ?? 0);
  await db.batch([
    before
      ? db
          .update(productVariants)
          .set({ ...input, updatedAt: now })
          // الشرط على المخزون القديم: لو اتغيّر في اللحظة دي، التحديث ما بيلمسش حاجة.
          .where(and(eq(productVariants.id, id), eq(productVariants.stockQty, before.stockQty)))
      : db
          .insert(productVariants)
          .values({ id, productId, ...input, createdAt: now, updatedAt: now }),
    ...(priceChanged
      ? [
          db.insert(priceHistory).values({
            variantId: id,
            priceHalalas: input.priceHalalas,
            compareAtHalalas: input.compareAtHalalas,
            changedBy: actorId,
            changedAt: now,
          }),
        ]
      : []),
    ...(stockDelta !== 0
      ? [
          db
            .insert(inventoryMovements)
            .values({ variantId: id, delta: stockDelta, reason: "manual", actorId, at: now }),
        ]
      : []),
  ]);
  await refreshProduct(db, productId);
  return id;
}

export async function deleteVariant(db: Db, productId: string, variantId: string): Promise<void> {
  await db
    .update(productVariants)
    .set({ deletedAt: Date.now() })
    .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, productId)));
  await refreshProduct(db, productId);
}

export async function softDeleteProduct(db: Db, productId: string): Promise<void> {
  const now = Date.now();
  await db
    .update(products)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(products.id, productId));
  await refreshProduct(db, productId);
}

export type BrandInput = Pick<
  Brand,
  "nameAr" | "nameEn" | "slugAr" | "slugEn" | "sort" | "pageContentAr" | "pageContentEn"
>;

export async function saveBrand(db: Db, id: string | null, input: BrandInput): Promise<string> {
  const now = Date.now();
  if (id) {
    await db
      .update(brands)
      .set({ ...input, updatedAt: now })
      .where(eq(brands.id, id));
    // اسم البراند جزء من نص البحث لكل منتجاته
    await refreshWhere(db, eq(products.brandId, id));
    return id;
  }
  const newId = crypto.randomUUID();
  await db.insert(brands).values({ id: newId, ...input, createdAt: now, updatedAt: now });
  return newId;
}

export type CategoryInput = Pick<
  Category,
  | "parentId"
  | "nameAr"
  | "nameEn"
  | "slugAr"
  | "slugEn"
  | "room"
  | "sort"
  | "descriptionAr"
  | "descriptionEn"
>;

export async function saveCategory(
  db: Db,
  id: string | null,
  input: CategoryInput,
): Promise<string> {
  const now = Date.now();
  if (id) {
    if (input.parentId) {
      // منع الحلقات: القسم ما ينفعش يبقى تحت نفسه أو تحت حد من أولاده
      const all = await listCategories(db);
      if (descendantIds(all, id).includes(input.parentId)) throw new Error("category cycle");
    }
    await db
      .update(categories)
      .set({ ...input, updatedAt: now })
      .where(eq(categories.id, id));
    return id;
  }
  const newId = crypto.randomUUID();
  await db.insert(categories).values({ id: newId, ...input, createdAt: now, updatedAt: now });
  return newId;
}

export function listSpecAttributes(db: Db): Promise<SpecAttribute[]> {
  return db.select().from(specAttributes).orderBy(asc(specAttributes.sort));
}

/** خطأ الـ unique (slug/sku/موديل مكرر) من D1. */
export function isUniqueViolation(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const cause = err.cause instanceof Error ? err.cause.message : "";
  return /UNIQUE constraint failed/i.test(`${err.message} ${cause}`);
}
