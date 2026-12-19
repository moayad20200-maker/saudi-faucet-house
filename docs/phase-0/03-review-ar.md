# المرحلة 0: نتيجة المراجعة المستقلة والتعديلات

> المراجع: الـ subagent `phase-reviewer` (ما شافش الوثائق وهي بتتكتب)، يوم 2026-12-19.
> الملف ده **بيعدّل** `01-plan-ar.md` و `02-erd-ar.md`: **لو فيه تعارض، اللي هنا هو الصح.**
> الـ ERD النهائي بيتكتب كـ migrations في المرحلة 1أ، وبيطبّق كل اللي تحت.

## اتحققت منه من توثيق Cloudflare الرسمي (cloudflare-docs MCP)
| النقطة | النتيجة |
|---|---|
| D1 والـ transactions | **صحيح:** D1 بيرفض `BEGIN/COMMIT` من الـ Worker. المتاح: `batch()` (transaction واحدة، وكلها يا تنجح يا تترجع)، و `UPDATE ... WHERE ... RETURNING` للعمليات الشرطية. |
| الـ Rate Limiting binding | **صحيح:** الفترة 10 أو 60 ثانية بس، ومحلي لكل موقع، وتقريبي. |
| الكاش والمسح بالـ tags | المراجع كان متخوّف إنه محتاج دومين. التوثيق الحالي فيه **Workers Caching** و `ctx.cache.purge({ tags })`، والكاش تابع للـ Worker نفسه مش للدومين. الـ purge بحدود الخطة المجانية. **هيتأكد عملياً في المرحلة 1أ على workers.dev**، والبديل لو ما اشتغلش: مفتاح كاش فيه رقم version بيزيد مع كل تعديل. |
| نسخ D1 الاحتياطي | التصدير متاح من Wrangler أو REST API (`/export`)، مش من الـ binding. |
| ما اتراجعش لسه | سقف PBKDF2 في Workers، ودعم trigram في FTS5 على D1، وحدود التسامح في تقريب الضريبة عند ZATCA. **هتتراجع قبل ما تتكتب في الكود.** |

## القرارات الجديدة (بتصلّح الملاحظات)

### 1. حرج: الريبو عام
الريبو `saudi-faucet-house` على GitHub **public**. PROMPT 0.5 بيطلبه private. **المطلوب من المالك** (خطوة واحدة، شرحها في الرد): Settings ← General ← آخر الصفحة Danger Zone ← Change visibility ← Make private.
مفيش أسرار في الريبو (الـ hooks بتمنع ده)، لكن فيه تفاصيل البيزنس.

### 2. حرج: قاعدة تقريب الضريبة (PROMPT 4.7)
- السعر المعروض **شامل** الضريبة 15%.
- لكل سطر: `gross = unit_price × qty − line_discount` (كله بالهللة).
- ضريبة السطر: `vat = floor((gross × 15 + 57) / 115)`. ده تقريب half-up بأعداد صحيحة بس، ومن غير float.
- صافي السطر: `net = gross − vat`.
- ضريبة الفاتورة = **مجموع** ضرايب السطور. ودايماً: `total = Σnet + Σvat`.
- الشحن ورسوم الـ COD بيتعاملوا **كسطور** في الفاتورة بنفس القاعدة.
- مكانها: `lib/money` + اختبارات بأمثلة محسوبة يدوياً (منها 3×10.00 ر.س).
- هتتراجع مع مواصفات ZATCA في المرحلة 2 قبل الإطلاق.

### 3. الخصومات (ترتيب ثابت)
عرض المنتج ← شريحة الجملة ← الكوبون (واحد بس، وفيه عمود `stackable` للمستقبل) ← الشحن المجاني.
- حد الشحن المجاني بيتحسب على الإجمالي **بعد** الخصم.
- خصم الطلب بيتوزّع على السطور بطريقة largest remainder ويتحفظ في `line_discount_halalas`.
- الإجمالي ما يقلّش عن صفر.
- جدول جديد: `order_discounts(order_id, source, ref_id, amount_halalas)` كـ snapshot.
- الكوبونات: `kind` (percent/fixed)، و `value_bp` أو `value_halalas`، و `max_discount_halalas`، و `used_count` بزيادة شرطية (`WHERE used_count < max_uses RETURNING`)، و `coupon_redemptions.phone_e164` عشان الضيف.

### 4. المرتجعات والاسترداد
- `return_items` بيتضافلها `amount_halalas` و `vat_halalas`.
- `refunds`: `order_id` إجباري، و `return_id` nullable، و `method` (gateway/bank_transfer)، و `iban_enc` مشفّر لاسترداد الـ COD يدوياً.

### 5. المستندات الضريبية
- جدول واحد `tax_documents(doc_type invoice|credit_note, seq, uuid, issued_at, prev_hash, hash, ref_invoice_id, return_id, ...)`. العدّاد (ICV) والسلسلة مشتركين بين الفواتير والإشعارات الدائنة.
- **append-only:** trigger بيمنع أي UPDATE أو DELETE.
- الحاجات اللي بتتغير بعد الإصدار بتتنقل لجداول منفصلة: `tax_document_files(pdf_r2_key)` و `zatca_submissions(status, response)`.
- `orders` بيتضاف عليها partial unique: فاتورة واحدة بس لكل طلب.

### 6. نمط الكتابة في D1
- `batch()` لأي كتابة متعددة.
- قيود `CHECK (reserved_qty <= stock_qty)`.
- حجز المخزون والكوبون والعدّاد كلهم بـ `UPDATE ... WHERE ... RETURNING`.
- integration test لكل نمط.

### 7. الصور
بتتجهز **في متصفح لوحة التحكم** وقت الرفع، بـ 4 مقاسات WebP عن طريق canvas. AVIF اختياري لاحقاً (wasm). حد للحجم (10MB) والأبعاد، وفحص magic bytes.

### 8. CSP والكاش
- الصفحات المتكاشة: CSP من غير inline (`script-src 'self'`) ومن غير nonce.
- Alpine بنسخة `@alpinejs/csp`، و htmx بـ `allowEval=false` ومن غير `hx-on`.
- CSRF بـ double-submit cookie، والفورم الحساسة fragment مش متكاش.

### 9. الـ Rate Limiting
الـ binding للـ burst بس (10/60 ثانية). الحدود الطويلة (الطلبات من نفس الرقم في اليوم، ومحاولات OTP، وقفل الحساب) بتتحسب باستعلامات على D1.

### 10. الصلاحيات (RBAC): مصفوفة مبدئية، المالك يعدّلها
| الدور | الطلبات | بيانات العميل | التكلفة والأرباح | المنتجات | الإعدادات والمستخدمين |
|---|---|---|---|---|---|
| المالك | كل حاجة | كاملة | نعم | كل حاجة | نعم |
| مدير المتجر | كل حاجة | كاملة | لا | كل حاجة | لا |
| خدمة العملاء | عرض وتحديث الحالة | كاملة | لا | عرض | لا |
| المورّد | طلباته بس: تجهيز وشحن | الاسم والجوال والعنوان ومبلغ التحصيل بس | لا | المخزون بس | لا |
| المحاسب | عرض | الاسم والرقم الضريبي | نعم (قراءة) | لا | لا |
اختبار لكل دور × كل route.

### 11. الأمان
- PBKDF2 بأعلى عدد iterations يسمح بيه Workers (هيتراجع) + pepper من Secrets.
- `admin_users` بيتضافلها `totp_last_step` و `recovery_codes_hash` و `failed_attempts` و `locked_until`.
- **الحقول المشفّرة:** IBAN، والرقم الضريبي للشركات، والعنوان الوطني التفصيلي. الإيميل والجوال بيتحفظوا من غير تشفير (عشان الـ unique والبحث يشتغلوا)، والوصول ليهم محكوم بالصلاحيات.
- `ip_hash` = HMAC بمفتاح سري. مفتاح التشفير له `key_id` عشان يتغيّر.

### 12. البيانات الشخصية (PDPL)
حذف الحساب = anonymization (الاسم والإيميل والجوال بيتشالوا) مع الاحتفاظ بالفواتير قانونياً (المدة يحددها الشريك، **سؤال 23**). `audit_log` بيسجّل أسماء الحقول اللي اتغيرت والـ IDs، **من غير** قيم PII.

### 13. تعديلات الـ ERD
- `customers.phone_e164` nullable + partial unique، وقيد: لازم إيميل أو جوال.
- `orders.contact_phone_e164` على كل الطلبات + index `(contact_phone_e164, created_at)`.
- `orders`: `terms_version` و `terms_accepted_at` و `shipping_zone_snapshot` و `expected_delivery_from/to` و `buyer_snapshot_json` (B2B).
- `order_items`: `product_id` و `finish_snapshot` و `unit_cost_halalas_snapshot`.
- `products` (أعمدة محسوبة وقت الكتابة): `min_price_halalas` و `max_discount_bp` و `rating_avg_x100` و `rating_count` و `sales_count` و `in_stock`.
- `product_specs`: `value_key` (slug ثابت للفلترة) + `value_ar/en` للعرض.
- `brands`: `slug_ar/en` + meta. Unique على `(brand_id, model_code)`.
- `stock_alerts`: `customer_id` nullable + phone/email.
- `shipping_rates`: `base_halalas` و `per_kg_halalas` و `min_days` و `max_days`، والوزن `ceil(weight_g/1000)`.
- `webhook_events(provider, event_id UNIQUE, signature_ok, processed_at)`، و `payments.raw_json` بيتفلتر من أي بيانات كارت.
- كل unique على slug/sku: partial `WHERE deleted_at IS NULL`.
- رقم الطلب 7 أرقام + retry عند التصادم.
- **فهارس إضافية:** `product_categories(category_id, product_id)`، `product_specs(product_id)` و `(attribute_id, value_key)`، `media(product_id, sort)`، `cart_items(cart_id)`، `carts(session_id)`، `sessions(token_hash)` unique، `otp_codes(target)`، `outbox(status, next_attempt_at)`، `reviews(product_id, status)`، `coupon_redemptions(coupon_id, customer_id)`، `stock_alerts(variant_id)`، `redirects(from_path)` unique، `categories(slug_ar)` و `(slug_en)` unique.

### 14. توفير كتابات D1
- `search_logs`: بيتسجل عند الإرسال أو النقر بس، مش مع كل حرف.
- `tracking_events`: في وضع الـ debug بس.
- Cron يومي بيمسح القديم.

### 15. الـ Cron
Cron واحد كل 5 دقايق بيوزّع المهام حسب الوقت (outbox sweeper، سلال متروكة، نشر مجدول)، وCron يومي (النسخ الاحتياطي عبر GitHub Actions + `wrangler d1 export` ← R2، والمطابقة، والـ feeds، وطلب التقييم). الإجمالي أقل من 5.

### 16. البحث
تحمّل الأخطاء الإملائية: trigram tokenizer لو D1 بيدعمه (هيتأكد)، وإلا قاموس تصحيح + المرادفات.

### 17. الاستيراد والرفع
- CSV/Excel بيتقرا في المتصفح ويتبعت على دفعات.
- ZIP الصور بيتفك في المتصفح.
- رفع العملاء (صور المرتجعات والتقييمات والضمان): فحص magic bytes والحجم، واسم عشوائي، و `Content-Type` ثابت + `Content-Disposition` عند الخدمة من R2.

### 18. noindex
`ALLOW_INDEXING=false` ← `X-Robots-Tag: noindex` + meta + `robots.txt Disallow` + إيقاف الـ sitemap والـ feeds. الـ staging **دايماً** noindex مهما كانت القيمة.

### 19. فرض قاعدة المبالغ في الكود
type `Halalas` (branded) في `lib/money`، وقاعدة lint بتمنع `parseFloat` و `toFixed` على المبالغ.

## مصفوفة التتبع (بنود PROMPT اللي ما كانتش في الخطة ← مرحلتها)
| البند في PROMPT | المرحلة |
|---|---|
| 4.6 فورم تواصل معانا (+ Turnstile) | 3 |
| 4.9 Dashboard أساسي، تعديل جماعي، نسخ منتج، معاينة قبل النشر | 1ب |
| 4.9 وضع صيانة الموقع | 1أ |
| 4.10 Product Feeds (Google/Meta/Snap/TikTok) | 4 |
| 4.12 PWA (manifest + service worker بسيط) | 5 |
| 4.13 مراقبة الأخطاء + تنبيه تيليجرام | 1أ (أساس) ← 6 (كامل) |
| النسخ الاحتياطي اليومي (بناؤه) | 1أ |
| المطابقة اليومية للمدفوعات | 2 |
| التاريخ الهجري جنب الميلادي | 1أ (أداة عرض) |
| البند 8: README، CHANGELOG (اتعمل)، admin-guide، launch-checklist | README في 1أ، admin-guide في 5، launch-checklist في 6 |

## سؤال جديد
23. **مدة الاحتفاظ بالفواتير والطلبات** بعد حذف العميل لحسابه (الشريك السعودي يحددها حسب النظام).
