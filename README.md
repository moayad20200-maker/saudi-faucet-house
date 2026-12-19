# بيت الخلاطات السعودي (Saudi Faucet House)

متجر إلكتروني لبيع الخلاطات وقطع الغيار في السعودية. المتطلبات الكاملة في `PROMPT.md`، وقواعد الشغل في `CLAUDE.md`، والخطة في `docs/phase-0/`.

## التشغيل محلياً

المطلوب Node 22 أو أحدث.

```bash
npm ci
```

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

بعدها افتح `http://localhost:8787`. لوحة التحكم على `/admin`.

## إنشاء حساب مدير (محلياً)

ضيف في ملف `.dev.vars` (متجاهل في git) المتغيرات `ADMIN_EMAIL` و`ADMIN_NAME` و`ADMIN_PASSWORD` (12 حرف على الأقل)، جنب الأسرار الثلاثة تحت. كده كلمة السر ما بتتكتبش في سجل الأوامر. وبعدها:

```bash
npm run admin:create
```

وامسح `ADMIN_PASSWORD` من الملف بعد ما الحساب يتعمل. أول دخول بيطلب تفعيل التحقق بخطوتين (Google Authenticator أو أي تطبيق TOTP).

## المتغيرات

| الاسم | النوع | الوصف |
|---|---|---|
| `ENVIRONMENT` | var | `development` / `staging` / `production` |
| `SITE_URL` | var | رابط الموقع (مفيش رابط ثابت في الكود) |
| `ALLOW_INDEXING` | var | `false` = كل الصفحات noindex. بيتجاهل `true` برّه الإنتاج |
| `MAINTENANCE_MODE` | var | `true` يقفل المتجر (اللوحة و`/health` شغالين) |
| `PBKDF2_ITERATIONS` | var | عدد دورات تشفير كلمات السر |
| `PASSWORD_PEPPER` | secret | 32 حرف على الأقل |
| `ENCRYPTION_KEY` | secret | 64 حرف hex (تشفير مفاتيح TOTP) |
| `HMAC_KEY` | secret | 64 حرف hex (إخفاء عناوين IP في السجلات) |

الأسرار بتتحط بـ `wrangler secret put <الاسم> --env staging`، ومحلياً في `.dev.vars`. ممنوع تتكتب في الكود.

## الأوامر

| الأمر | الوظيفة |
|---|---|
| `npm run check` | تنسيق + lint + أنواع + كل الاختبارات (بوابة الـ commit والنشر) |
| `npm test` | الاختبارات بس (وحدة + تكامل على D1 في الذاكرة) |
| `npm run db:generate` | يولّد migration جديدة من `src/db/schema.ts` |
| `npm run types` | يحدّث أنواع الـ bindings بعد تعديل `wrangler.jsonc` |
| `npm run deploy:staging` | فحص ثم نشر على staging |

## الرجوع لنسخة سابقة

`docs/rollback-ar.md`.
