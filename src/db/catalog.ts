/**
 * Drizzle schema للكتالوج (المرحلة 1ب).
 * نفس القواعد: المبالغ *_halalas INTEGER شاملة الضريبة، الأوقات *_at INTEGER (UTC ms)، الـ IDs نصية.
 * كل unique على slug/sku/model جزئي (WHERE deleted_at IS NULL) عشان الـ soft delete.
 * جدول البحث search_index (FTS5) بيتعمل في migration يدوية، وبيتبني من products.search_text.
 */
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { adminUsers } from "./schema";

const alive = sql`deleted_at IS NULL`;

export const PRODUCT_STATUSES = ["draft", "published", "hidden", "discontinued"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const FINISHES = [
  "chrome",
  "matte_black",
  "gold",
  "brushed_gold",
  "brushed_nickel",
  "gunmetal",
  "white",
] as const;
export type Finish = (typeof FINISHES)[number];

export const ROOMS = ["kitchen", "bathroom"] as const;
export const SPEC_TYPES = ["enum", "number", "text", "bool"] as const;
export const MEDIA_KINDS = ["image", "video", "pdf_drawing", "pdf_manual"] as const;
export const RELATION_TYPES = ["spare_part", "accessory", "alternative", "similar"] as const;
export const STOCK_REASONS = [
  "import",
  "order_reserve",
  "order_release",
  "order_ship",
  "return",
  "manual",
  "supplier_sync",
] as const;

export const brands = sqliteTable(
  "brands",
  {
    id: text("id").primaryKey(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    slugAr: text("slug_ar").notNull(),
    slugEn: text("slug_en").notNull(),
    logoR2Key: text("logo_r2_key"),
    pageContentAr: text("page_content_ar"),
    pageContentEn: text("page_content_en"),
    metaTitleAr: text("meta_title_ar"),
    metaTitleEn: text("meta_title_en"),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    uniqueIndex("brands_slug_ar_uq").on(t.slugAr).where(alive),
    uniqueIndex("brands_slug_en_uq").on(t.slugEn).where(alive),
  ],
);

export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    parentId: text("parent_id"),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    slugAr: text("slug_ar").notNull(),
    slugEn: text("slug_en").notNull(),
    room: text("room", { enum: ROOMS }),
    descriptionAr: text("description_ar"),
    descriptionEn: text("description_en"),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    uniqueIndex("categories_slug_ar_uq").on(t.slugAr).where(alive),
    uniqueIndex("categories_slug_en_uq").on(t.slugEn).where(alive),
    index("categories_parent_idx").on(t.parentId, t.sort),
    check("categories_room_chk", sql`${t.room} IS NULL OR ${t.room} IN ('kitchen','bathroom')`),
  ],
);

export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    brandId: text("brand_id").references(() => brands.id),
    modelCode: text("model_code").notNull(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    slugAr: text("slug_ar").notNull(),
    slugEn: text("slug_en").notNull(),
    descriptionAr: text("description_ar"),
    descriptionEn: text("description_en"),
    inTheBoxAr: text("in_the_box_ar"),
    inTheBoxEn: text("in_the_box_en"),
    countryOfOrigin: text("country_of_origin"),
    warrantyMonths: integer("warranty_months"),
    status: text("status", { enum: PRODUCT_STATUSES }).notNull().default("draft"),
    publishAt: integer("publish_at"),
    metaTitleAr: text("meta_title_ar"),
    metaTitleEn: text("meta_title_en"),
    metaDescAr: text("meta_desc_ar"),
    metaDescEn: text("meta_desc_en"),
    // أعمدة محسوبة وقت الكتابة (03-review §13) عشان صفحات القوائم ما تعملش joins تقيلة.
    minPriceHalalas: integer("min_price_halalas"),
    maxDiscountBp: integer("max_discount_bp").notNull().default(0),
    inStock: integer("in_stock", { mode: "boolean" }).notNull().default(false),
    salesCount: integer("sales_count").notNull().default(0),
    ratingAvgX100: integer("rating_avg_x100").notNull().default(0),
    ratingCount: integer("rating_count").notNull().default(0),
    // نص البحث بعد normalizeArabic: اسم + براند + موديل + SKUs + مواصفات. مصدر search_index.
    searchText: text("search_text").notNull().default(""),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    uniqueIndex("products_slug_ar_uq").on(t.slugAr).where(alive),
    uniqueIndex("products_slug_en_uq").on(t.slugEn).where(alive),
    uniqueIndex("products_brand_model_uq").on(t.brandId, t.modelCode).where(alive),
    index("products_status_publish_idx").on(t.status, t.publishAt),
    index("products_listing_idx").on(t.status, t.minPriceHalalas),
    index("products_newest_idx").on(t.status, t.createdAt),
    check("products_status_chk", sql`${t.status} IN ('draft','published','hidden','discontinued')`),
  ],
);

export const productVariants = sqliteTable(
  "product_variants",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    sku: text("sku").notNull(),
    barcode: text("barcode"),
    finish: text("finish", { enum: FINISHES }),
    size: text("size"),
    mountType: text("mount_type"),
    priceHalalas: integer("price_halalas").notNull(),
    compareAtHalalas: integer("compare_at_halalas"),
    costHalalas: integer("cost_halalas"),
    weightG: integer("weight_g"),
    lengthMm: integer("length_mm"),
    widthMm: integer("width_mm"),
    heightMm: integer("height_mm"),
    stockQty: integer("stock_qty").notNull().default(0),
    reservedQty: integer("reserved_qty").notNull().default(0),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(3),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    uniqueIndex("variants_sku_uq").on(t.sku).where(alive),
    index("variants_product_idx").on(t.productId, t.sort),
    check("variants_price_chk", sql`${t.priceHalalas} >= 0`),
    check(
      "variants_compare_chk",
      sql`${t.compareAtHalalas} IS NULL OR ${t.compareAtHalalas} > ${t.priceHalalas}`,
    ),
    check("variants_stock_chk", sql`${t.stockQty} >= 0 AND ${t.reservedQty} >= 0`),
  ],
);

export const specAttributes = sqliteTable(
  "spec_attributes",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull().unique(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    type: text("type", { enum: SPEC_TYPES }).notNull(),
    unit: text("unit"),
    filterable: integer("filterable", { mode: "boolean" }).notNull().default(false),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [check("spec_type_chk", sql`${t.type} IN ('enum','number','text','bool')`)],
);

export const productSpecs = sqliteTable(
  "product_specs",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    attributeId: text("attribute_id")
      .notNull()
      .references(() => specAttributes.id),
    // value_key: slug ثابت للفلترة (03-review §13)، و value_ar/en للعرض، و value_num للمدى.
    valueKey: text("value_key"),
    valueAr: text("value_ar"),
    valueEn: text("value_en"),
    valueNum: real("value_num"),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.attributeId] }),
    index("specs_attr_key_idx").on(t.attributeId, t.valueKey),
    index("specs_attr_num_idx").on(t.attributeId, t.valueNum),
  ],
);

export const productCategories = sqliteTable(
  "product_categories",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    categoryId: text("category_id")
      .notNull()
      .references(() => categories.id),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.categoryId] }),
    index("product_categories_cat_idx").on(t.categoryId, t.productId),
  ],
);

export const media = sqliteTable(
  "media",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    variantId: text("variant_id").references(() => productVariants.id),
    kind: text("kind", { enum: MEDIA_KINDS }).notNull(),
    r2Key: text("r2_key").notNull(),
    // المقاسات الجاهزة اللي اتولدت وقت الرفع: [{w, format, key}]
    variantsJson: text("variants_json"),
    altAr: text("alt_ar"),
    altEn: text("alt_en"),
    width: integer("width"),
    height: integer("height"),
    sort: integer("sort").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("media_product_idx").on(t.productId, t.sort)],
);

export const productRelations = sqliteTable(
  "product_relations",
  {
    fromProductId: text("from_product_id")
      .notNull()
      .references(() => products.id),
    toProductId: text("to_product_id")
      .notNull()
      .references(() => products.id),
    type: text("type", { enum: RELATION_TYPES }).notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.fromProductId, t.toProductId, t.type] }),
    check("relations_self_chk", sql`${t.fromProductId} <> ${t.toProductId}`),
  ],
);

export const productCompatModels = sqliteTable(
  "product_compat_models",
  {
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    compatibleModelCode: text("compatible_model_code").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.compatibleModelCode] }),
    index("compat_model_idx").on(t.compatibleModelCode),
  ],
);

export const priceHistory = sqliteTable(
  "price_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    variantId: text("variant_id")
      .notNull()
      .references(() => productVariants.id),
    priceHalalas: integer("price_halalas").notNull(),
    compareAtHalalas: integer("compare_at_halalas"),
    changedBy: text("changed_by").references(() => adminUsers.id),
    changedAt: integer("changed_at").notNull(),
  },
  (t) => [index("price_history_variant_idx").on(t.variantId, t.changedAt)],
);

export const inventoryMovements = sqliteTable(
  "inventory_movements",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    variantId: text("variant_id")
      .notNull()
      .references(() => productVariants.id),
    delta: integer("delta").notNull(),
    reason: text("reason", { enum: STOCK_REASONS }).notNull(),
    refId: text("ref_id"),
    actorId: text("actor_id"),
    at: integer("at").notNull(),
  },
  (t) => [index("inventory_variant_idx").on(t.variantId, t.at)],
);

export const searchSynonyms = sqliteTable(
  "search_synonyms",
  {
    groupId: text("group_id").notNull(),
    termNorm: text("term_norm").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.termNorm] }),
    index("synonyms_term_idx").on(t.termNorm),
  ],
);

export const searchLogs = sqliteTable(
  "search_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    queryNorm: text("query_norm").notNull(),
    resultsCount: integer("results_count").notNull(),
    clickedProductId: text("clicked_product_id"),
    locale: text("locale").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("search_logs_created_idx").on(t.createdAt),
    index("search_logs_zero_idx").on(t.resultsCount, t.createdAt),
  ],
);
