# المرحلة 0 — قاعدة البيانات (ERD)

> قواعد ثابتة: كل المبالغ `INTEGER` بالهللة (`*_halalas`)، وكل الأوقات `INTEGER` بالـ Unix ms بتوقيت UTC (`*_at`)، والـ IDs نصية (ULID) عشان ما تكشفش عدد الطلبات.
> الحذف soft delete (`deleted_at`) للمنتجات والطلبات والعملاء. الفواتير والإشعارات الدائنة وسجل النشاط **append-only** (ممنوع UPDATE/DELETE، ومتأمّن بـ triggers في SQLite).
> الأعمدة المكررة في كل جدول (`id, created_at, updated_at`) مش مكتوبة تحت عشان الاختصار.

## 1) الكتالوج

```mermaid
erDiagram
  categories ||--o{ categories : "parent"
  categories ||--o{ product_categories : ""
  brands ||--o{ products : ""
  products ||--o{ product_categories : ""
  products ||--o{ product_variants : ""
  products ||--o{ product_specs : ""
  products ||--o{ media : ""
  product_variants ||--o{ media : ""
  products ||--o{ product_relations : "from"
  products ||--o{ product_relations : "to"
  products ||--o{ bundle_items : "bundle"
  product_variants ||--o{ bundle_items : "item"
  spec_attributes ||--o{ product_specs : ""
  product_variants ||--o{ price_history : ""
  product_variants ||--o{ inventory_movements : ""
  products ||--o{ product_compat_models : ""

  products {
    text brand_id FK
    text model_code "كود الموديل - unique"
    text name_ar
    text name_en
    text slug_ar "unique"
    text slug_en "unique"
    text description_ar
    text description_en
    text country_of_origin
    int warranty_months
    text status "draft|published|hidden|discontinued"
    int publish_at "جدولة النشر"
    text meta_title_ar
    text meta_title_en
    text meta_desc_ar
    text meta_desc_en
    text in_the_box_ar
    text in_the_box_en
    int deleted_at
  }
  product_variants {
    text product_id FK
    text sku "unique"
    text barcode
    text finish "chrome|matte_black|gold|brushed_gold|brushed_nickel|gunmetal"
    text size
    text mount_type
    int price_halalas "شامل الضريبة"
    int compare_at_halalas
    int cost_halalas "للإدارة بس"
    int weight_g
    int length_mm
    int width_mm
    int height_mm
    int stock_qty
    int reserved_qty
    int low_stock_threshold
    int sort
    int deleted_at
  }
  spec_attributes {
    text key "material|cartridge|mount|holes|spout_height_mm|..."
    text name_ar
    text name_en
    text type "enum|number|text|bool"
    text unit
    int filterable
  }
  product_specs {
    text product_id FK
    text attribute_id FK
    text value_ar
    text value_en
    real value_num "للفلترة بالمدى"
  }
  media {
    text product_id FK
    text variant_id FK "اختياري"
    text kind "image|video|pdf_drawing|pdf_manual"
    text r2_key
    text variants_json "مقاسات WebP/AVIF الجاهزة"
    text alt_ar
    text alt_en
    int width
    int height
    int sort
  }
  categories {
    text parent_id FK
    text name_ar
    text name_en
    text slug_ar
    text slug_en
    text room "kitchen|bathroom|null"
    int sort
    text meta_json
  }
  product_categories {
    text product_id FK
    text category_id FK
  }
  brands {
    text name_ar
    text name_en
    text slug
    text logo_r2_key
    text page_content_ar
    text page_content_en
  }
  product_relations {
    text from_product_id FK
    text to_product_id FK
    text type "spare_part|accessory|alternative|similar"
  }
  bundle_items {
    text bundle_product_id FK
    text variant_id FK
    int qty
  }
  price_history {
    text variant_id FK
    int price_halalas
    int compare_at_halalas
    text changed_by FK
    int changed_at
  }
  inventory_movements {
    text variant_id FK
    int delta
    text reason "import|order_reserve|order_release|order_ship|return|manual|supplier_sync"
    text ref_id
    text actor_id
  }
  product_compat_models {
    text product_id FK "قطعة الغيار"
    text compatible_model_code "موديل الخلاط"
  }
```

## 2) البحث

| الجدول | الوصف |
|---|---|
| `search_index` (FTS5 virtual) | `product_id`, `text_norm` (اسم + براند + موديل + SKU + مواصفات بعد التوحيد)، والترتيب بـ bm25 + المبيعات |
| `search_synonyms` | `group_id`, `term_norm`: كل كلمات المجموعة مترادفة (خلاط = حنفية = صنبور = mixer…)، وبتتعدّل من لوحة التحكم |
| `search_logs` | `query_raw`, `query_norm`, `results_count`, `clicked_product_id`, `session_id`: لتقرير "عمليات بحث من غير نتايج" |

## 3) العملاء والسلال والطلبات

```mermaid
erDiagram
  customers ||--o{ addresses : ""
  customers ||--o{ wishlist_items : ""
  customers ||--o{ stock_alerts : ""
  customers ||--o{ orders : ""
  customers ||--o{ carts : ""
  companies ||--o{ customers : "B2B"
  carts ||--o{ cart_items : ""
  orders ||--o{ order_items : ""
  orders ||--o{ order_status_history : ""
  orders ||--o{ payments : ""
  orders ||--o{ invoices : ""
  orders ||--o{ returns : ""
  orders ||--o{ shipments : ""
  orders ||--o{ order_notes : ""
  returns ||--o{ return_items : ""
  returns ||--o{ refunds : ""
  invoices ||--o{ credit_notes : ""
  order_items ||--o{ warranty_claims : ""

  customers {
    text phone_e164 "unique"
    text email "unique, nullable"
    text name
    text locale "ar|en"
    text company_id FK
    text price_group_id FK
    int marketing_opt_in
    int marketing_opt_in_at
    int cod_blocked
    int deleted_at
  }
  addresses {
    text customer_id FK
    text region_id FK
    text city_id FK
    text district
    text street
    text building_no
    text postal_code
    text additional_no
    real lat
    real lng
    int is_default
  }
  carts {
    text customer_id FK "nullable للضيف"
    text session_id
    text coupon_code
    int expires_at
  }
  cart_items {
    text cart_id FK
    text variant_id FK
    int qty
  }
  orders {
    text number "SFH-26-48213 unique"
    text customer_id FK
    text guest_phone_e164
    text guest_email
    text status "new|confirmed|processing|shipped|delivered|cancelled|delivery_failed|returned"
    text payment_method "cod|card|applepay|stcpay|tabby|tamara"
    text payment_status "pending|paid|failed|refunded|partially_refunded"
    text shipping_address_json "snapshot"
    int subtotal_excl_vat_halalas
    int discount_halalas
    int shipping_halalas
    int cod_fee_halalas
    int vat_halalas
    int total_halalas
    text idempotency_key "unique"
    text coupon_code
    text utm_json "source/medium/campaign/..."
    int risk_score
    text locale
    int deleted_at
  }
  order_items {
    text order_id FK
    text variant_id FK
    text sku_snapshot
    text name_ar_snapshot
    text name_en_snapshot
    int unit_price_halalas "شامل الضريبة وقت الشراء"
    int vat_rate_bp "1500 = 15%"
    int qty
    int line_discount_halalas
    int line_vat_halalas
    int line_total_halalas
  }
  order_status_history {
    text order_id FK
    text from_status
    text to_status
    text actor_id
    text reason
  }
  payments {
    text order_id FK
    text provider
    text provider_ref "unique"
    int amount_halalas
    text status
    text raw_json
  }
  shipments {
    text order_id FK
    text carrier
    text tracking_no
    int shipped_at
    int delivered_at
  }
  invoices {
    text order_id FK
    int seq_no "unique - ما يتكررش"
    text type "simplified|standard"
    text uuid
    int issued_at
    text seller_vat_no
    text buyer_vat_no
    text payload_json "كل البيانات ثابتة"
    text qr_tlv_base64
    text prev_hash
    text hash
    text pdf_r2_key
    text zatca_status "not_required|pending|reported|cleared|rejected"
  }
  credit_notes {
    text invoice_id FK
    int seq_no
    text reason
    int amount_halalas
    int vat_halalas
    text payload_json
    text qr_tlv_base64
  }
  returns {
    text order_id FK
    text rma_no
    text status "requested|approved|rejected|received|inspected|refunded|exchanged"
    text reason
    text photos_json
  }
  return_items {
    text return_id FK
    text order_item_id FK
    int qty
  }
  refunds {
    text return_id FK
    text payment_id FK
    int amount_halalas
    text status
  }
  warranty_claims {
    text order_item_id FK
    text status
    text description
    text photos_json
  }
  wishlist_items {
    text customer_id FK
    text product_id FK
  }
  stock_alerts {
    text customer_id FK
    text variant_id FK
    text channel
    int notified_at
  }
  order_notes {
    text order_id FK
    text admin_id FK
    text body
  }
  companies {
    text legal_name
    text cr_no
    text vat_no
    text status "pending|approved|rejected"
  }
```

## 4) العروض والشحن والـ B2B والتقييمات

| الجدول | أهم الأعمدة |
|---|---|
| `coupons` | `code` unique، `type` (percent/fixed/free_shipping)، `value`، `min_subtotal_halalas`، `max_uses`، `per_customer_limit`، `starts_at`، `ends_at`، `scope_json` (منتجات/أقسام/براندات) |
| `coupon_redemptions` | `coupon_id`، `order_id`، `customer_id` |
| `promotions` | `type` (qty_discount/buy_x_get_y/bundle_price/flash_sale)، `rules_json`، `priority`، `stackable`، `starts_at`، `ends_at` |
| `price_groups` / `price_group_rules` | شرائح أسعار الجملة لكل عميل أو مجموعة |
| `quote_requests` / `quote_items` / `quotes` | طلب عرض سعر ← رد الإدارة بـ PDF ← تحويله لطلب |
| `saved_lists` / `saved_list_items` | قوايم مشتريات محفوظة للشركات |
| `regions` / `cities` | المناطق والمدن بالعربي والإنجليزي |
| `shipping_zones` / `shipping_rates` | المنطقة/المدينة ← سعر أساسي + لكل كيلو + مدة التوصيل (أيام عمل) |
| `holidays` | الإجازات الرسمية (لحساب مدة التوصيل)، والويكند جمعة وسبت ثابت في الكود |
| `cod_blocklist` | `phone_e164`، `reason`، `added_by` |
| `reviews` | `product_id`، `order_item_id` (verified buyer)، `rating`، `body`، `photos_json`، `status` (pending/approved/rejected) |
| `questions` / `answers` | سؤال وجواب على المنتج |

## 5) الإدارة والنظام

| الجدول | أهم الأعمدة |
|---|---|
| `admin_users` | `email`، `name`، `password_hash` (PBKDF2 من WebCrypto)، `totp_secret_enc`، `role` (owner/manager/orders/accountant/supplier)، `active` |
| `admin_sessions` / `customer_sessions` | `token_hash`، `user_id`، `expires_at`، `ip_hash`، `ua` |
| `otp_codes` | `target`، `code_hash`، `attempts`، `expires_at` |
| `audit_log` (append-only) | `actor_id`، `action`، `entity`، `entity_id`، `before_json`، `after_json`، `ip_hash` |
| `settings` | `key` → `value_json` (بيانات المنشأة، والرقم الضريبي، والسوشيال، والـ pixels، ووضع الصيانة) |
| `feature_flags` | `key`، `enabled`، `config_json` (cod, card_payments, whatsapp_auto, sms, tracking_meta…) |
| `pages` / `blog_posts` | محتوى ثابت ومدونة بالعربي والإنجليزي + SEO |
| `home_blocks` / `banners` | ترتيب بلوكات الرئيسية والبانرات الموسمية بتاريخ بداية ونهاية |
| `message_templates` | `key`، `channel`، `locale`، `subject`، `body` (قوالب تتعدّل من اللوحة) |
| `redirects` | `from_path` → `to_path`، `code` (301) |
| `import_jobs` / `import_rows` | مين رفع، وإمتى، والملف، وdry-run، وعدد الصفوف الناجحة والفاشلة، والخطأ لكل سطر، وإمكانية التراجع |
| `outbox` | أحداث مستنية تتبعت للـ Queue (`type`، `payload_json`، `status`، `attempts`) |
| `tracking_events` | آخر الأحداث اللي اتبعتت لكل منصة ورد المنصة (لصفحة "اختبار التتبع") |
| `newsletter_subscribers` | double opt-in: `email`، `confirm_token_hash`، `confirmed_at`، `unsubscribed_at` |
| `counters` | `name` → `value` (تسلسل الفواتير والإشعارات الدائنة، ويزيد جوه transaction) |
| `seed_marker` | علامة إن البيانات تجريبية، والسكريبت بيرفض يشتغل لو `ENV=production` |

## 6) الـ Indexes الأساسية (عشان حدود القراءة في D1)
- `products(status, publish_at)`، و`product_variants(product_id)`، و`product_variants(sku)`، و`product_specs(attribute_id, value_num)`
- `orders(status, created_at)`، و`orders(customer_id)`، و`orders(number)`، و`orders(guest_phone_e164)`
- `order_items(order_id)`، و`invoices(seq_no)`، و`audit_log(entity, entity_id)`، و`search_logs(created_at)`
- كل استعلام في صفحة عامة هيتراجع بـ `EXPLAIN QUERY PLAN` في الاختبارات، عشان ما فيش full table scan.
