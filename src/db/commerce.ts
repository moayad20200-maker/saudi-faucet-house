/**
 * Drizzle schema للشراء (المرحلة 2): السلة، والطلبات، والشحن، والكوبونات، والمستندات الضريبية، والـ outbox.
 * نفس القواعد: المبالغ *_halalas INTEGER شاملة الضريبة، الأوقات *_at INTEGER (UTC ms).
 * الـ triggers (حماية المخزون والكوبون، ومنع تعديل الفواتير) في migration يدوية بعد دي.
 */
import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { productVariants, products } from "./catalog";
import { adminUsers } from "./schema";

export const ORDER_STATUSES = [
  "new",
  "confirmed",
  "preparing",
  "shipped",
  "delivered",
  "cancelled",
  "failed_delivery",
  "returned",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_METHODS = ["cod"] as const;
export const PAYMENT_STATUSES = ["pending", "paid", "refunded"] as const;
export const ACTOR_TYPES = ["system", "admin", "customer"] as const;
export const COUPON_KINDS = ["percent", "fixed"] as const;
export const TAX_DOC_TYPES = ["invoice", "credit_note"] as const;
export const OUTBOX_STATUSES = ["pending", "done", "failed", "skipped"] as const;

/** إعدادات المتجر (المفتاح ← قيمة JSON). القيم الافتراضية في الكود، ومفيش بيانات وهمية. */
export const storeSettings = sqliteTable("store_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at").notNull(),
  updatedBy: text("updated_by").references(() => adminUsers.id),
});

export const regions = sqliteTable("regions", {
  id: text("id").primaryKey(),
  nameAr: text("name_ar").notNull(),
  nameEn: text("name_en").notNull(),
  sort: integer("sort").notNull().default(0),
});

export const cities = sqliteTable(
  "cities",
  {
    id: text("id").primaryKey(),
    regionId: text("region_id")
      .notNull()
      .references(() => regions.id),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [index("cities_region_idx").on(t.regionId, t.sort)],
);

/** سعر الشحن لكل منطقة: أول كيلو + كل كيلو زيادة، ومدة التوصيل بأيام العمل. */
export const shippingRates = sqliteTable(
  "shipping_rates",
  {
    regionId: text("region_id")
      .primaryKey()
      .references(() => regions.id),
    baseHalalas: integer("base_halalas").notNull(),
    perKgHalalas: integer("per_kg_halalas").notNull().default(0),
    minDays: integer("min_days").notNull(),
    maxDays: integer("max_days").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check(
      "shipping_rates_chk",
      sql`${t.baseHalalas} >= 0 AND ${t.perKgHalalas} >= 0 AND ${t.minDays} >= 0 AND ${t.maxDays} >= ${t.minDays}`,
    ),
  ],
);

export const holidays = sqliteTable("holidays", {
  date: text("date").primaryKey(), // YYYY-MM-DD بتوقيت الرياض
  nameAr: text("name_ar").notNull(),
});

export const carts = sqliteTable("carts", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const cartItems = sqliteTable(
  "cart_items",
  {
    cartId: text("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    variantId: text("variant_id")
      .notNull()
      .references(() => productVariants.id),
    qty: integer("qty").notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.cartId, t.variantId] }),
    check("cart_items_qty_chk", sql`${t.qty} BETWEEN 1 AND 99`),
  ],
);

export const coupons = sqliteTable(
  "coupons",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull().unique(), // دايماً كابيتال
    kind: text("kind", { enum: COUPON_KINDS }).notNull(),
    valueBp: integer("value_bp"),
    valueHalalas: integer("value_halalas"),
    maxDiscountHalalas: integer("max_discount_halalas"),
    minSubtotalHalalas: integer("min_subtotal_halalas"),
    maxUses: integer("max_uses"),
    usedCount: integer("used_count").notNull().default(0),
    perPhoneLimit: integer("per_phone_limit").notNull().default(1),
    startsAt: integer("starts_at"),
    endsAt: integer("ends_at"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    stackable: integer("stackable", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    check(
      "coupons_value_chk",
      sql`(${t.kind} = 'percent' AND ${t.valueBp} BETWEEN 1 AND 10000) OR (${t.kind} = 'fixed' AND ${t.valueHalalas} > 0)`,
    ),
    check("coupons_used_chk", sql`${t.usedCount} >= 0`),
  ],
);

export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    number: text("number").notNull().unique(), // SFH-26-1234567
    accessTokenHash: text("access_token_hash").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    status: text("status", { enum: ORDER_STATUSES }).notNull().default("new"),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }).notNull(),
    paymentStatus: text("payment_status", { enum: PAYMENT_STATUSES }).notNull().default("pending"),
    customerName: text("customer_name").notNull(),
    contactPhoneE164: text("contact_phone_e164").notNull(),
    contactEmail: text("contact_email"),
    regionId: text("region_id")
      .notNull()
      .references(() => regions.id),
    cityId: text("city_id")
      .notNull()
      .references(() => cities.id),
    // العنوان الوطني التفصيلي مشفّر (AES-GCM) — القرار 11.
    addressEnc: text("address_enc").notNull(),
    shippingZoneSnapshot: text("shipping_zone_snapshot").notNull(),
    customerNote: text("customer_note"),
    subtotalHalalas: integer("subtotal_halalas").notNull(),
    discountHalalas: integer("discount_halalas").notNull().default(0),
    shippingHalalas: integer("shipping_halalas").notNull().default(0),
    codFeeHalalas: integer("cod_fee_halalas").notNull().default(0),
    totalHalalas: integer("total_halalas").notNull(),
    vatHalalas: integer("vat_halalas").notNull(),
    weightKg: integer("weight_kg").notNull(),
    locale: text("locale", { enum: ["ar", "en"] }).notNull(),
    termsVersion: text("terms_version").notNull(),
    termsAcceptedAt: integer("terms_accepted_at").notNull(),
    expectedDeliveryFrom: text("expected_delivery_from"),
    expectedDeliveryTo: text("expected_delivery_to"),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    ipHash: text("ip_hash").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    statusChangedAt: integer("status_changed_at").notNull(),
    deletedAt: integer("deleted_at"),
  },
  (t) => [
    index("orders_status_idx").on(t.status, t.createdAt),
    index("orders_phone_idx").on(t.contactPhoneE164, t.createdAt),
    index("orders_ip_idx").on(t.ipHash, t.createdAt),
    index("orders_created_idx").on(t.createdAt),
    check(
      "orders_money_chk",
      sql`${t.subtotalHalalas} >= 0 AND ${t.discountHalalas} >= 0 AND ${t.shippingHalalas} >= 0 AND ${t.codFeeHalalas} >= 0 AND ${t.totalHalalas} >= 0 AND ${t.vatHalalas} >= 0`,
    ),
  ],
);

/** بنود الطلب: snapshot كامل وقت الطلب، فأي تعديل في المنتج بعدين ما يأثرش على الطلبات القديمة. */
export const orderItems = sqliteTable(
  "order_items",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    variantId: text("variant_id")
      .notNull()
      .references(() => productVariants.id),
    sku: text("sku").notNull(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    finishSnapshot: text("finish_snapshot"),
    unitPriceHalalas: integer("unit_price_halalas").notNull(),
    qty: integer("qty").notNull(),
    lineDiscountHalalas: integer("line_discount_halalas").notNull().default(0),
    grossHalalas: integer("gross_halalas").notNull(),
    vatHalalas: integer("vat_halalas").notNull(),
    netHalalas: integer("net_halalas").notNull(),
    unitCostHalalasSnapshot: integer("unit_cost_halalas_snapshot"),
    weightG: integer("weight_g"),
  },
  (t) => [
    index("order_items_order_idx").on(t.orderId),
    check("order_items_qty_chk", sql`${t.qty} > 0`),
  ],
);

export const orderDiscounts = sqliteTable(
  "order_discounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    source: text("source", { enum: ["coupon"] }).notNull(),
    refId: text("ref_id"),
    code: text("code"),
    amountHalalas: integer("amount_halalas").notNull(),
  },
  (t) => [index("order_discounts_order_idx").on(t.orderId)],
);

export const couponRedemptions = sqliteTable(
  "coupon_redemptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    couponId: text("coupon_id")
      .notNull()
      .references(() => coupons.id),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    phoneE164: text("phone_e164").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("coupon_redemptions_phone_idx").on(t.couponId, t.phoneE164)],
);

/** كل تغيير حالة: مين وإمتى وليه (PROMPT 4.8). */
export const orderStatusHistory = sqliteTable(
  "order_status_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    fromStatus: text("from_status", { enum: ORDER_STATUSES }),
    toStatus: text("to_status", { enum: ORDER_STATUSES }).notNull(),
    reason: text("reason"),
    actorType: text("actor_type", { enum: ACTOR_TYPES }).notNull(),
    actorId: text("actor_id"),
    at: integer("at").notNull(),
  },
  (t) => [index("order_status_history_order_idx").on(t.orderId, t.at)],
);

/**
 * الفواتير والإشعارات الدائنة في جدول واحد بعدّاد وسلسلة hash مشتركة (القرار 5).
 * append-only: trigger بيمنع أي UPDATE أو DELETE. الحاجات اللي بتتغير بعد الإصدار في جداول تانية.
 */
export const taxDocuments = sqliteTable(
  "tax_documents",
  {
    id: text("id").primaryKey(),
    docType: text("doc_type", { enum: TAX_DOC_TYPES }).notNull(),
    seq: integer("seq").notNull().unique(), // ICV: ما يتكررش وما فيهوش فراغات
    uuid: text("uuid").notNull().unique(),
    number: text("number").notNull().unique(), // INV-000001
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    refDocumentId: text("ref_document_id"),
    issuedAt: integer("issued_at").notNull(),
    sellerName: text("seller_name").notNull(),
    sellerVatNumber: text("seller_vat_number").notNull(),
    sellerCr: text("seller_cr"),
    sellerAddress: text("seller_address"),
    buyerName: text("buyer_name").notNull(),
    linesJson: text("lines_json").notNull(),
    totalHalalas: integer("total_halalas").notNull(),
    vatHalalas: integer("vat_halalas").notNull(),
    netHalalas: integer("net_halalas").notNull(),
    qrBase64: text("qr_base64").notNull(),
    prevHash: text("prev_hash").notNull().unique(), // مفيش فرعين في السلسلة
    hash: text("hash").notNull().unique(),
    issuedBy: text("issued_by"),
  },
  (t) => [
    uniqueIndex("tax_documents_one_invoice_uq")
      .on(t.orderId)
      .where(sql`doc_type = 'invoice'`),
    index("tax_documents_order_idx").on(t.orderId),
  ],
);

/** أحداث بتتبعت بعدين (إشعارات تيليجرام...)، بتتكتب في نفس الـ batch بتاع الطلب عشان ما تضيعش. */
export const outbox = sqliteTable(
  "outbox",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    payload: text("payload").notNull(),
    status: text("status", { enum: OUTBOX_STATUSES }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at").notNull(),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    doneAt: integer("done_at"),
  },
  (t) => [index("outbox_status_idx").on(t.status, t.nextAttemptAt)],
);

/** أرقام ممنوع عليها الدفع عند الاستلام (رفض استلام متكرر). */
export const codBlocklist = sqliteTable("cod_blocklist", {
  phoneE164: text("phone_e164").primaryKey(),
  reason: text("reason"),
  createdAt: integer("created_at").notNull(),
  createdBy: text("created_by").references(() => adminUsers.id),
});
