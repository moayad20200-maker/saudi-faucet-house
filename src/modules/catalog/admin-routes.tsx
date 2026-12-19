/**
 * لوحة التحكم للكتالوج: المنتجات وأنواعها (variants) والمواصفات، والأقسام، والبراندات.
 * فورمات HTML عادية (من غير JS) عشان تشتغل على أي موبايل، وكل حفظ بيتسجل في سجل النشاط.
 */
import { Hono, type Context } from "hono";
import type { Child } from "hono/jsx";
import { drizzle } from "drizzle-orm/d1";
import { z } from "zod";
import { FINISHES, PRODUCT_STATUSES, ROOMS, type Finish } from "../../db/catalog";
import { formatAmount, halalas, parseRiyals } from "../../lib/money";
import { can } from "../admin/rbac";
import type { AdminContext, AppEnv } from "../../types";
import {
  Alert,
  Badge,
  Button,
  Card,
  CheckboxField,
  Field,
  LinkButton,
  SelectField,
  Table,
  TextAreaField,
} from "../../ui/components";
import { page } from "../admin/page";
import { writeAudit } from "../audit/service";
import { requireAdmin } from "../auth/middleware";
import { cm } from "./messages";
import {
  adminGetProduct,
  adminListProducts,
  deleteVariant,
  isUniqueViolation,
  StockConflictError,
  listBrands,
  listCategories,
  listSpecAttributes,
  saveBrand,
  saveCategory,
  saveProduct,
  saveVariant,
  softDeleteProduct,
  type Category,
  type SpecAttribute,
  type SpecInput,
  type Variant,
} from "./service";
import { slugify } from "./text";

const m = cm("ar");
const DUPLICATE = "الرابط أو الكود أو الـ SKU مستخدم قبل كده. غيّره وحاول تاني.";

export const catalogAdminRoutes = new Hono<AppEnv>();

type Raw = Record<string, string>;

/** الفورم كـ نصوص (القيم المتكررة زي الأقسام بترجع في مفتاح منفصل). */
async function readForm(
  c: Context<AppEnv>,
): Promise<{ raw: Raw; multi: Record<string, string[]> }> {
  const body = await c.req.parseBody({ all: true });
  const raw: Raw = {};
  const multi: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(body)) {
    const list = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
    multi[k] = list;
    raw[k] = list[0] ?? "";
  }
  return { raw, multi };
}

/** الرابط من اللي المدير كتبه، ولو طلع فاضي (رموز بس) يرجع للاسم، ولو فاضي برضه رقم عشوائي. */
function safeSlug(typed: string, fallback: string): string {
  return slugify(typed) || slugify(fallback) || crypto.randomUUID().slice(0, 8);
}

const db = (c: Context<AppEnv>) => drizzle(c.env.DB);
const admin = (c: Context<AppEnv>) => c.get("admin") as AdminContext;
const audit = (c: Context<AppEnv>, action: string, entity: string, entityId: string) =>
  writeAudit(db(c), admin(c), c.get("ipHash"), { action, entity, entityId });

/** حقل اختياري: بيتقص، والحقل الغايب زي الفاضي. */
const formStr = (max = 10_000) =>
  z.preprocess((v: unknown) => (typeof v === "string" ? v.trim() : ""), z.string().max(max));
const optText = (max: number) => formStr(max).transform((v) => (v === "" ? null : v));
const optInt = (min: number, max: number) =>
  formStr()
    .transform((v) => (v === "" ? null : Number(v)))
    .pipe(z.number().int().min(min).max(max).nullable());
/** حد منطقي للسعر (مليون ريال) عشان غلطة كتابة ما تعدّيش (مراجعة 1ب #19). */
const MAX_PRICE = 100_000_000;
const money = z.string().transform((v, ctx) => {
  try {
    const value = parseRiyals(v);
    if (value > MAX_PRICE) throw new RangeError("too large");
    return value;
  } catch {
    ctx.addIssue({ code: "custom", message: "اكتب السعر بالريال، مثلاً 649 أو 649.50" });
    return z.NEVER;
  }
});
const optMoney = formStr().transform((v, ctx) => {
  if (v.trim() === "") return null;
  try {
    const value = parseRiyals(v);
    if (value > MAX_PRICE) throw new RangeError("too large");
    return value;
  } catch {
    ctx.addIssue({ code: "custom", message: "اكتب السعر بالريال، مثلاً 799" });
    return z.NEVER;
  }
});

function firstError(error: z.ZodError): string {
  const issue = error.issues[0];
  return issue ? `${issue.path.join(".")}: ${issue.message}` : "البيانات غير صحيحة";
}

const riyals = (h: number | null) => (h === null ? "" : formatAmount(halalas(h)));

// ───────────────────────── المنتجات ─────────────────────────

const productSchema = z.object({
  nameAr: z.string().trim().min(2, "الاسم العربي مطلوب").max(200),
  nameEn: z.string().trim().min(2, "الاسم الإنجليزي مطلوب").max(200),
  modelCode: z.string().trim().min(1, "كود الموديل مطلوب").max(60),
  brandId: z.string().transform((v) => (v === "" ? null : v)),
  slugAr: z.string().trim().max(80),
  slugEn: z.string().trim().max(80),
  status: z.enum(PRODUCT_STATUSES),
  descriptionAr: optText(8000),
  descriptionEn: optText(8000),
  inTheBoxAr: optText(1000),
  inTheBoxEn: optText(1000),
  countryOfOrigin: optText(60),
  warrantyMonths: optInt(0, 240),
  metaTitleAr: optText(70),
  metaTitleEn: optText(70),
  metaDescAr: optText(170),
  metaDescEn: optText(170),
});

function parseSpecs(raw: Raw, attrs: readonly SpecAttribute[]): SpecInput[] | string {
  const out: SpecInput[] = [];
  for (const a of attrs) {
    const ar = (raw[`spec_${a.id}_ar`] ?? "").trim();
    const en = (raw[`spec_${a.id}_en`] ?? "").trim();
    if (a.type === "number") {
      if (ar === "") continue;
      const n = Number(ar.replace(",", "."));
      if (!Number.isFinite(n) || n < 0) return `${a.nameAr}: لازم رقم`;
      out.push({ attributeId: a.id, valueAr: ar, valueEn: ar, valueNum: n, valueKey: String(n) });
    } else if (a.type === "bool") {
      if (ar !== "yes" && ar !== "no") continue;
      out.push({
        attributeId: a.id,
        valueAr: ar === "yes" ? m.yes : m.no,
        valueEn: ar === "yes" ? "Yes" : "No",
        valueNum: null,
        valueKey: ar,
      });
    } else {
      if (ar === "" && en === "") continue;
      out.push({
        attributeId: a.id,
        valueAr: ar || en,
        valueEn: en || ar,
        valueNum: null,
        valueKey: a.type === "enum" ? slugify(en || ar) : null,
      });
    }
  }
  return out;
}

interface ProductFormProps {
  action: string;
  raw: Raw;
  categoryIds: readonly string[];
  brands: { id: string; nameAr: string }[];
  categories: Category[];
  attrs: SpecAttribute[];
  error?: string;
}

function categoryLabel(all: readonly Category[], c: Category): string {
  const parent = all.find((p) => p.id === c.parentId);
  return parent ? `${parent.nameAr} ← ${c.nameAr}` : c.nameAr;
}

const ProductForm = (p: ProductFormProps) => {
  const v = (k: string) => p.raw[k] ?? "";
  return (
    <form method="post" action={p.action} class="grid gap-6">
      {p.error ? <Alert tone="danger">{p.error}</Alert> : null}
      <Card title="البيانات الأساسية">
        <div class="grid gap-4 md:grid-cols-2">
          <Field label="الاسم بالعربي" name="nameAr" value={v("nameAr")} required maxlength={200} />
          <Field
            label="الاسم بالإنجليزي"
            name="nameEn"
            value={v("nameEn")}
            required
            maxlength={200}
            dirOverride="ltr"
          />
          <Field
            label="كود الموديل"
            name="modelCode"
            value={v("modelCode")}
            required
            maxlength={60}
            dirOverride="ltr"
          />
          <SelectField
            label="البراند"
            name="brandId"
            value={v("brandId")}
            options={[
              { value: "", label: "بدون" },
              ...p.brands.map((b) => ({ value: b.id, label: b.nameAr })),
            ]}
          />
          <SelectField
            label="الحالة"
            name="status"
            value={v("status") || "draft"}
            options={PRODUCT_STATUSES.map((s) => ({ value: s, label: m.statuses[s] }))}
            hint="المنتج بيظهر للعملاء لما يبقى «منشور» بس."
          />
          <Field
            label="الضمان (بالشهور)"
            name="warrantyMonths"
            value={v("warrantyMonths")}
            inputmode="numeric"
          />
          <Field label="بلد المنشأ" name="countryOfOrigin" value={v("countryOfOrigin")} />
        </div>
      </Card>

      <Card title="الأقسام">
        {p.categories.length === 0 ? (
          <p class="text-sm text-muted">
            مفيش أقسام لسه.{" "}
            <a class="underline" href="/admin/categories">
              ضيف قسم
            </a>
            .
          </p>
        ) : (
          <div class="grid gap-1 md:grid-cols-2">
            {p.categories.map((c) => (
              <CheckboxField
                label={categoryLabel(p.categories, c)}
                name="categoryIds"
                value={c.id}
                checked={p.categoryIds.includes(c.id)}
              />
            ))}
          </div>
        )}
      </Card>

      <Card title="الوصف">
        <div class="grid gap-4 md:grid-cols-2">
          <TextAreaField
            label="الوصف بالعربي"
            name="descriptionAr"
            value={v("descriptionAr")}
            rows={6}
          />
          <TextAreaField
            label="الوصف بالإنجليزي"
            name="descriptionEn"
            value={v("descriptionEn")}
            rows={6}
            dirOverride="ltr"
          />
          <TextAreaField
            label="محتويات العلبة (عربي)"
            name="inTheBoxAr"
            value={v("inTheBoxAr")}
            rows={3}
          />
          <TextAreaField
            label="محتويات العلبة (إنجليزي)"
            name="inTheBoxEn"
            value={v("inTheBoxEn")}
            rows={3}
            dirOverride="ltr"
          />
        </div>
      </Card>

      <Card title="المواصفات">
        <p class="mb-4 text-sm text-muted">سيب الخانة فاضية لو المواصفة مش مناسبة للمنتج.</p>
        <div class="grid gap-4 md:grid-cols-2">
          {p.attrs.map((a) =>
            a.type === "bool" ? (
              <SelectField
                label={a.nameAr}
                name={`spec_${a.id}_ar`}
                value={v(`spec_${a.id}_ar`)}
                options={[
                  { value: "", label: "—" },
                  { value: "yes", label: m.yes },
                  { value: "no", label: m.no },
                ]}
              />
            ) : a.type === "number" ? (
              <Field
                label={`${a.nameAr}${a.unit ? ` (${a.unit})` : ""}`}
                name={`spec_${a.id}_ar`}
                value={v(`spec_${a.id}_ar`)}
                inputmode="decimal"
              />
            ) : (
              <div class="grid grid-cols-2 gap-2">
                <Field
                  label={`${a.nameAr} (عربي)`}
                  name={`spec_${a.id}_ar`}
                  value={v(`spec_${a.id}_ar`)}
                />
                <Field
                  label={`${a.nameEn} (EN)`}
                  name={`spec_${a.id}_en`}
                  value={v(`spec_${a.id}_en`)}
                  dirOverride="ltr"
                />
              </div>
            ),
          )}
        </div>
      </Card>

      <Card title="الرابط ونتائج البحث (اختياري)">
        <div class="grid gap-4 md:grid-cols-2">
          <Field
            label="رابط المنتج بالعربي"
            name="slugAr"
            value={v("slugAr")}
            hint="لو سبته فاضي بيتعمل من الاسم والموديل."
          />
          <Field
            label="رابط المنتج بالإنجليزي"
            name="slugEn"
            value={v("slugEn")}
            dirOverride="ltr"
          />
          <Field
            label="عنوان SEO (عربي)"
            name="metaTitleAr"
            value={v("metaTitleAr")}
            maxlength={70}
          />
          <Field
            label="عنوان SEO (EN)"
            name="metaTitleEn"
            value={v("metaTitleEn")}
            maxlength={70}
            dirOverride="ltr"
          />
          <TextAreaField
            label="وصف SEO (عربي)"
            name="metaDescAr"
            value={v("metaDescAr")}
            rows={2}
          />
          <TextAreaField
            label="وصف SEO (EN)"
            name="metaDescEn"
            value={v("metaDescEn")}
            rows={2}
            dirOverride="ltr"
          />
        </div>
      </Card>

      <div class="flex gap-3">
        <Button type="submit">حفظ المنتج</Button>
        <LinkButton href="/admin/products" variant="ghost">
          رجوع
        </LinkButton>
      </div>
    </form>
  );
};

async function productFormData(c: Context<AppEnv>) {
  const [brands, categories, attrs] = await Promise.all([
    listBrands(db(c)),
    listCategories(db(c)),
    listSpecAttributes(db(c)),
  ]);
  return { brands, categories, attrs };
}

catalogAdminRoutes.get("/products", requireAdmin("products.view"), async (c) => {
  const q = c.req.query("q") ?? "";
  const status = c.req.query("status") ?? "all";
  const rows = await adminListProducts(db(c), { q, status });
  return page(
    c,
    "المنتجات",
    <div class="grid gap-6">
      <form method="get" class="flex flex-wrap items-end gap-3">
        <div class="min-w-64 flex-1">
          <Field label="بحث" name="q" value={q} placeholder="الاسم أو كود الموديل" />
        </div>
        <SelectField
          label="الحالة"
          name="status"
          value={status}
          options={[
            { value: "all", label: "الكل" },
            ...PRODUCT_STATUSES.map((s) => ({ value: s, label: m.statuses[s] })),
          ]}
        />
        <Button type="submit" variant="secondary">
          عرض
        </Button>
        <LinkButton href="/admin/products/new">منتج جديد</LinkButton>
      </form>
      <Table
        head={["المنتج", "الموديل", "البراند", "أقل سعر", "المخزون", "الحالة"]}
        empty="مفيش منتجات لسه."
        rows={rows.map(({ product: p, brand }) => [
          <a class="font-semibold underline" href={`/admin/products/${p.id}`}>
            {p.nameAr}
          </a>,
          <span dir="ltr">{p.modelCode}</span>,
          brand?.nameAr ?? "—",
          p.minPriceHalalas === null ? "—" : `${riyals(p.minPriceHalalas)} ${m.currency}`,
          <Badge tone={p.inStock ? "success" : "warning"}>{p.inStock ? m.inStock : "نفد"}</Badge>,
          <Badge tone={p.status === "published" ? "success" : "info"}>
            {m.statuses[p.status]}
          </Badge>,
        ])}
      />
    </div>,
  );
});

catalogAdminRoutes.get("/products/new", requireAdmin("products.manage"), async (c) => {
  const data = await productFormData(c);
  return page(
    c,
    "منتج جديد",
    <ProductForm
      action="/admin/products/new"
      raw={{ status: "draft" }}
      categoryIds={[]}
      {...data}
    />,
  );
});

async function handleProductSave(c: Context<AppEnv>, id: string | null) {
  const { raw, multi } = await readForm(c);
  const data = await productFormData(c);
  const categoryIds = (multi.categoryIds ?? []).filter((cid) =>
    data.categories.some((x) => x.id === cid),
  );
  const action = id ? `/admin/products/${id}` : "/admin/products/new";
  const fail = (error: string) =>
    page(
      c,
      id ? "تعديل منتج" : "منتج جديد",
      <ProductForm {...{ action, raw, categoryIds, error, ...data }} />,
    );

  const parsed = productSchema.safeParse(raw);
  if (!parsed.success) return fail(firstError(parsed.error));
  const specs = parseSpecs(raw, data.attrs);
  if (typeof specs === "string") return fail(specs);
  const input = parsed.data;
  if (input.brandId && !data.brands.some((b) => b.id === input.brandId))
    return fail("البراند مش موجود");
  try {
    const saved = await saveProduct(
      db(c),
      id,
      {
        ...input,
        slugAr: safeSlug(input.slugAr, `${input.nameAr} ${input.modelCode}`),
        slugEn: safeSlug(input.slugEn, `${input.nameEn} ${input.modelCode}`),
        publishAt: null,
      },
      categoryIds,
      specs,
    );
    await audit(c, "catalog.product_saved", "product", saved);
    return c.redirect(`/admin/products/${saved}?saved=1`, 303);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(DUPLICATE);
    throw err;
  }
}

catalogAdminRoutes.post("/products/new", requireAdmin("products.manage"), (c) =>
  handleProductSave(c, null),
);

function productRaw(found: NonNullable<Awaited<ReturnType<typeof adminGetProduct>>>): Raw {
  const p = found.product;
  const raw: Raw = {};
  for (const [k, val] of Object.entries(p)) if (typeof val === "string") raw[k] = val;
  raw.brandId = p.brandId ?? "";
  raw.warrantyMonths = p.warrantyMonths === null ? "" : String(p.warrantyMonths);
  for (const s of found.specs) {
    raw[`spec_${s.attributeId}_ar`] =
      s.valueKey === "yes" || s.valueKey === "no" ? s.valueKey : (s.valueAr ?? "");
    raw[`spec_${s.attributeId}_en`] = s.valueEn ?? "";
  }
  return raw;
}

const VariantFields = ({
  v,
  prefix,
  showCost,
}: {
  v?: Variant;
  prefix: string;
  showCost: boolean;
}) => (
  <div class="grid gap-3 md:grid-cols-4">
    <Field label="SKU" name="sku" value={v?.sku ?? ""} required dirOverride="ltr" maxlength={64} />
    <SelectField
      label="التشطيب"
      name="finish"
      value={v?.finish ?? ""}
      options={[
        { value: "", label: "—" },
        ...FINISHES.map((f) => ({ value: f, label: m.finishes[f] })),
      ]}
    />
    <Field
      label={`السعر شامل الضريبة (${m.currency})`}
      name="price"
      value={riyals(v?.priceHalalas ?? null)}
      required
      inputmode="decimal"
    />
    <Field
      label="السعر قبل الخصم"
      name="compareAt"
      value={riyals(v?.compareAtHalalas ?? null)}
      inputmode="decimal"
    />
    <Field
      label="المخزون"
      name="stockQty"
      value={String(v?.stockQty ?? 0)}
      inputmode="numeric"
      required
    />
    <Field
      label="تنبيه المخزون القليل"
      name="lowStockThreshold"
      value={String(v?.lowStockThreshold ?? 3)}
      inputmode="numeric"
    />
    {/* التكلفة بيانات مالية: بتظهر بس لصاحب finance.view (مراجعة 1ب #4). */}
    {showCost ? (
      <Field
        label="التكلفة (للإدارة بس)"
        name="cost"
        value={riyals(v?.costHalalas ?? null)}
        inputmode="decimal"
      />
    ) : null}
    <Field
      label="الوزن (جرام)"
      name="weightG"
      value={v?.weightG === null || v === undefined ? "" : String(v.weightG)}
      inputmode="numeric"
    />
    <Field label="المقاس" name="size" value={v?.size ?? ""} />
    <Field label="الباركود" name="barcode" value={v?.barcode ?? ""} dirOverride="ltr" />
    <Field label="الترتيب" name="sort" value={String(v?.sort ?? 0)} inputmode="numeric" />
    <input type="hidden" name="prefix" value={prefix} />
    {v ? <input type="hidden" name="stockSeen" value={String(v.stockQty)} /> : null}
  </div>
);

const variantSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, "الـ SKU مطلوب")
    .max(64)
    .transform((s) => s.toUpperCase()),
  barcode: optText(64),
  finish: z
    .union([z.enum(FINISHES), z.literal("")])
    .transform((f): Finish | null => (f === "" ? null : f)),
  size: optText(40),
  price: money,
  compareAt: optMoney,
  cost: optMoney,
  weightG: optInt(0, 1_000_000),
  stockQty: z.coerce.number().int().min(0, "المخزون ما ينفعش يبقى سالب").max(1_000_000),
  lowStockThreshold: z.coerce.number().int().min(0).max(10_000),
  sort: z.coerce.number().int().min(0).max(10_000),
  stockSeen: optInt(0, 1_000_000),
});

catalogAdminRoutes.get("/products/:id", requireAdmin("products.view"), async (c) => {
  const found = await adminGetProduct(db(c), c.req.param("id"));
  if (!found) return c.notFound();
  return renderEdit(c, found, c.req.query("saved") ? "اتحفظ." : undefined);
});

async function renderEdit(
  c: Context<AppEnv>,
  found: NonNullable<Awaited<ReturnType<typeof adminGetProduct>>>,
  notice?: string,
  variantError?: string,
  productForm?: Child,
) {
  const data = await productFormData(c);
  const p = found.product;
  const showCost = can(admin(c).role, "finance.view");
  return page(
    c,
    p.nameAr,
    <div class="grid gap-8">
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      <div class="flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={p.status === "published" ? "success" : "info"}>{m.statuses[p.status]}</Badge>
        {p.status === "published" ? (
          <a class="underline" href={`/p/${p.slugAr}`}>
            عرض في المتجر
          </a>
        ) : null}
      </div>

      <Card title="الأنواع والأسعار والمخزون">
        {variantError ? (
          <div class="mb-4">
            <Alert tone="danger">{variantError}</Alert>
          </div>
        ) : null}
        {found.variants.length === 0 ? (
          <p class="mb-4 text-sm text-muted">
            ضيف نوع واحد على الأقل (SKU وسعر) عشان المنتج يظهر بسعر.
          </p>
        ) : null}
        <div class="grid gap-4">
          {found.variants.map((v) => (
            <details class="rounded-2xl border border-line p-4">
              <summary class="cursor-pointer font-semibold">
                <span dir="ltr">{v.sku}</span> · {v.finish ? m.finishes[v.finish] : "—"} ·{" "}
                {riyals(v.priceHalalas)} {m.currency} · المخزون {String(v.stockQty)}
              </summary>
              <form
                method="post"
                action={`/admin/products/${p.id}/variants/${v.id}`}
                class="mt-4 grid gap-4"
              >
                <VariantFields v={v} prefix={v.id} showCost={showCost} />
                <div class="flex gap-3">
                  <Button type="submit" variant="secondary">
                    حفظ النوع
                  </Button>
                </div>
              </form>
              <form
                method="post"
                action={`/admin/products/${p.id}/variants/${v.id}/delete`}
                class="mt-2"
              >
                <Button type="submit" variant="ghost">
                  حذف النوع
                </Button>
              </form>
            </details>
          ))}
          <details
            class="rounded-2xl border border-dashed border-line-strong p-4"
            open={found.variants.length === 0}
          >
            <summary class="cursor-pointer font-semibold">+ نوع جديد</summary>
            <form method="post" action={`/admin/products/${p.id}/variants`} class="mt-4 grid gap-4">
              <VariantFields prefix="new" showCost={showCost} />
              <div>
                <Button type="submit">إضافة النوع</Button>
              </div>
            </form>
          </details>
        </div>
      </Card>

      {productForm ?? (
        <ProductForm
          action={`/admin/products/${p.id}`}
          raw={productRaw(found)}
          categoryIds={found.categoryIds}
          {...data}
        />
      )}

      <Card title="حذف المنتج">
        <p class="mb-4 text-sm text-muted">
          المنتج بيختفي من المتجر والبحث، وبيفضل محفوظ في قاعدة البيانات (الطلبات القديمة ما
          بتتأثرش).
        </p>
        <form method="post" action={`/admin/products/${p.id}/delete`}>
          <Button type="submit" variant="danger">
            حذف المنتج
          </Button>
        </form>
      </Card>
    </div>,
  );
}

catalogAdminRoutes.post("/products/:id", requireAdmin("products.manage"), async (c) => {
  const found = await adminGetProduct(db(c), c.req.param("id"));
  if (!found) return c.notFound();
  return handleProductSave(c, found.product.id);
});

async function handleVariantSave(c: Context<AppEnv>, variantId: string | null) {
  const found = await adminGetProduct(db(c), c.req.param("id") ?? "");
  if (!found) return c.notFound();
  if (variantId && !found.variants.some((v) => v.id === variantId)) return c.notFound();
  const { raw } = await readForm(c);
  const parsed = variantSchema.safeParse(raw);
  if (!parsed.success) return renderEdit(c, found, undefined, firstError(parsed.error));
  const v = parsed.data;
  if (v.compareAt !== null && v.compareAt <= v.price) {
    return renderEdit(c, found, undefined, "السعر قبل الخصم لازم يكون أكبر من السعر الحالي.");
  }
  try {
    const id = await saveVariant(
      db(c),
      found.product.id,
      variantId,
      {
        sku: v.sku,
        barcode: v.barcode,
        finish: v.finish,
        size: v.size,
        mountType: null,
        priceHalalas: v.price,
        compareAtHalalas: v.compareAt,
        // اللي ما عندوش finance.view ما بيشوفش الخانة، فالتكلفة القديمة بتفضل زي ما هي.
        costHalalas: can(admin(c).role, "finance.view")
          ? v.cost
          : (found.variants.find((x) => x.id === variantId)?.costHalalas ?? null),
        weightG: v.weightG,
        stockQty: v.stockQty,
        lowStockThreshold: v.lowStockThreshold,
        sort: v.sort,
      },
      admin(c).id,
      v.stockSeen ?? undefined,
    );
    await audit(c, "catalog.variant_saved", "variant", id);
    return c.redirect(`/admin/products/${found.product.id}?saved=1`, 303);
  } catch (err) {
    if (isUniqueViolation(err)) return renderEdit(c, found, undefined, DUPLICATE);
    if (err instanceof StockConflictError) {
      return renderEdit(
        c,
        found,
        undefined,
        `المخزون اتغيّر من وقت ما فتحت الصفحة (دلوقتي ${String(err.currentStock)}). راجع الرقم واحفظ تاني.`,
      );
    }
    if (err instanceof RangeError && err.message === "stock below reserved") {
      return renderEdit(
        c,
        found,
        undefined,
        "المخزون ما ينفعش يقل عن الكمية المحجوزة لطلبات مفتوحة.",
      );
    }
    throw err;
  }
}

catalogAdminRoutes.post("/products/:id/variants", requireAdmin("products.manage"), (c) =>
  handleVariantSave(c, null),
);
catalogAdminRoutes.post("/products/:id/variants/:vid", requireAdmin("products.manage"), (c) =>
  handleVariantSave(c, c.req.param("vid")),
);

catalogAdminRoutes.post(
  "/products/:id/variants/:vid/delete",
  requireAdmin("products.manage"),
  async (c) => {
    const found = await adminGetProduct(db(c), c.req.param("id"));
    const vid = c.req.param("vid");
    if (!found?.variants.some((v) => v.id === vid)) return c.notFound();
    await deleteVariant(db(c), found.product.id, vid);
    await audit(c, "catalog.variant_deleted", "variant", vid);
    return c.redirect(`/admin/products/${found.product.id}?saved=1`, 303);
  },
);

catalogAdminRoutes.post("/products/:id/delete", requireAdmin("products.manage"), async (c) => {
  const found = await adminGetProduct(db(c), c.req.param("id"));
  if (!found) return c.notFound();
  await softDeleteProduct(db(c), found.product.id);
  await audit(c, "catalog.product_deleted", "product", found.product.id);
  return c.redirect("/admin/products", 303);
});

// ───────────────────────── الأقسام ─────────────────────────

const categorySchema = z.object({
  nameAr: z.string().trim().min(2, "الاسم العربي مطلوب").max(80),
  nameEn: z.string().trim().min(2, "الاسم الإنجليزي مطلوب").max(80),
  slugAr: z.string().trim().max(80),
  slugEn: z.string().trim().max(80),
  parentId: z.string().transform((v) => (v === "" ? null : v)),
  room: z.union([z.enum(ROOMS), z.literal("")]).transform((r) => (r === "" ? null : r)),
  sort: z.coerce.number().int().min(0).max(10_000),
  descriptionAr: optText(2000),
  descriptionEn: optText(2000),
});

const CategoryForm = (p: {
  action: string;
  raw: Raw;
  all: Category[];
  selfId?: string;
  error?: string;
}) => (
  <form method="post" action={p.action} class="grid gap-4">
    {p.error ? <Alert tone="danger">{p.error}</Alert> : null}
    <div class="grid gap-4 md:grid-cols-2">
      <Field label="الاسم بالعربي" name="nameAr" value={p.raw.nameAr ?? ""} required />
      <Field
        label="الاسم بالإنجليزي"
        name="nameEn"
        value={p.raw.nameEn ?? ""}
        required
        dirOverride="ltr"
      />
      <SelectField
        label="القسم الرئيسي"
        name="parentId"
        value={p.raw.parentId ?? ""}
        options={[
          { value: "", label: "بدون (قسم رئيسي)" },
          ...p.all
            .filter((c) => c.id !== p.selfId)
            .map((c) => ({ value: c.id, label: categoryLabel(p.all, c) })),
        ]}
      />
      <SelectField
        label="الغرفة"
        name="room"
        value={p.raw.room ?? ""}
        options={[
          { value: "", label: "—" },
          { value: "kitchen", label: "المطبخ" },
          { value: "bathroom", label: "الحمام" },
        ]}
      />
      <Field
        label="الرابط بالعربي"
        name="slugAr"
        value={p.raw.slugAr ?? ""}
        hint="لو فاضي بيتعمل من الاسم."
      />
      <Field label="الرابط بالإنجليزي" name="slugEn" value={p.raw.slugEn ?? ""} dirOverride="ltr" />
      <Field label="الترتيب" name="sort" value={p.raw.sort ?? "0"} inputmode="numeric" />
    </div>
    <div class="grid gap-4 md:grid-cols-2">
      <TextAreaField
        label="وصف القسم (عربي)"
        name="descriptionAr"
        value={p.raw.descriptionAr ?? ""}
        rows={3}
      />
      <TextAreaField
        label="وصف القسم (EN)"
        name="descriptionEn"
        value={p.raw.descriptionEn ?? ""}
        rows={3}
        dirOverride="ltr"
      />
    </div>
    <div>
      <Button type="submit">حفظ القسم</Button>
    </div>
  </form>
);

catalogAdminRoutes.get("/categories", requireAdmin("products.manage"), async (c) => {
  const all = await listCategories(db(c));
  return page(
    c,
    "الأقسام",
    <div class="grid gap-8">
      {c.req.query("saved") ? <Alert tone="success">اتحفظ.</Alert> : null}
      <Table
        head={["القسم", "الرابط", "الغرفة", "الترتيب"]}
        empty="مفيش أقسام لسه."
        rows={all.map((cat) => [
          <a class="font-semibold underline" href={`/admin/categories/${cat.id}`}>
            {categoryLabel(all, cat)}
          </a>,
          <span dir="ltr">{cat.slugEn}</span>,
          cat.room === "kitchen" ? "المطبخ" : cat.room === "bathroom" ? "الحمام" : "—",
          String(cat.sort),
        ])}
      />
      <Card title="قسم جديد">
        <CategoryForm action="/admin/categories" raw={{}} all={all} />
      </Card>
    </div>,
  );
});

async function handleCategorySave(c: Context<AppEnv>, id: string | null) {
  const { raw } = await readForm(c);
  const all = await listCategories(db(c));
  const action = id ? `/admin/categories/${id}` : "/admin/categories";
  const fail = (error: string) =>
    page(
      c,
      id ? "تعديل قسم" : "قسم جديد",
      <CategoryForm {...{ action, raw, all, error, ...(id ? { selfId: id } : {}) }} />,
    );
  const parsed = categorySchema.safeParse(raw);
  if (!parsed.success) return fail(firstError(parsed.error));
  const input = parsed.data;
  if (input.parentId && !all.some((x) => x.id === input.parentId))
    return fail("القسم الرئيسي مش موجود");
  try {
    const saved = await saveCategory(db(c), id, {
      ...input,
      slugAr: safeSlug(input.slugAr, input.nameAr),
      slugEn: safeSlug(input.slugEn, input.nameEn),
    });
    await audit(c, "catalog.category_saved", "category", saved);
    return c.redirect("/admin/categories?saved=1", 303);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(DUPLICATE);
    if (err instanceof Error && err.message === "category cycle") {
      return fail("القسم ما ينفعش يبقى تحت نفسه أو تحت قسم من أقسامه الفرعية.");
    }
    throw err;
  }
}

catalogAdminRoutes.post("/categories", requireAdmin("products.manage"), (c) =>
  handleCategorySave(c, null),
);

catalogAdminRoutes.get("/categories/:id", requireAdmin("products.manage"), async (c) => {
  const all = await listCategories(db(c));
  const cat = all.find((x) => x.id === c.req.param("id"));
  if (!cat) return c.notFound();
  const raw: Raw = {};
  for (const [k, val] of Object.entries(cat)) if (typeof val === "string") raw[k] = val;
  raw.sort = String(cat.sort);
  return page(
    c,
    `تعديل: ${cat.nameAr}`,
    <Card>
      <CategoryForm action={`/admin/categories/${cat.id}`} raw={raw} all={all} selfId={cat.id} />
    </Card>,
  );
});

catalogAdminRoutes.post("/categories/:id", requireAdmin("products.manage"), async (c) => {
  const all = await listCategories(db(c));
  const id = c.req.param("id");
  if (!all.some((x) => x.id === id)) return c.notFound();
  return handleCategorySave(c, id);
});

// ───────────────────────── البراندات ─────────────────────────

const brandSchema = z.object({
  nameAr: z.string().trim().min(1, "الاسم العربي مطلوب").max(80),
  nameEn: z.string().trim().min(1, "الاسم الإنجليزي مطلوب").max(80),
  slugAr: z.string().trim().max(80),
  slugEn: z.string().trim().max(80),
  sort: z.coerce.number().int().min(0).max(10_000),
  pageContentAr: optText(5000),
  pageContentEn: optText(5000),
});

const BrandForm = (p: { action: string; raw: Raw; error?: string }) => (
  <form method="post" action={p.action} class="grid gap-4">
    {p.error ? <Alert tone="danger">{p.error}</Alert> : null}
    <div class="grid gap-4 md:grid-cols-2">
      <Field label="الاسم بالعربي" name="nameAr" value={p.raw.nameAr ?? ""} required />
      <Field
        label="الاسم بالإنجليزي"
        name="nameEn"
        value={p.raw.nameEn ?? ""}
        required
        dirOverride="ltr"
      />
      <Field
        label="الرابط بالعربي"
        name="slugAr"
        value={p.raw.slugAr ?? ""}
        hint="لو فاضي بيتعمل من الاسم."
      />
      <Field label="الرابط بالإنجليزي" name="slugEn" value={p.raw.slugEn ?? ""} dirOverride="ltr" />
      <Field label="الترتيب" name="sort" value={p.raw.sort ?? "0"} inputmode="numeric" />
    </div>
    <div class="grid gap-4 md:grid-cols-2">
      <TextAreaField
        label="نبذة عن البراند (عربي)"
        name="pageContentAr"
        value={p.raw.pageContentAr ?? ""}
        rows={3}
      />
      <TextAreaField
        label="نبذة عن البراند (EN)"
        name="pageContentEn"
        value={p.raw.pageContentEn ?? ""}
        rows={3}
        dirOverride="ltr"
      />
    </div>
    <div>
      <Button type="submit">حفظ البراند</Button>
    </div>
  </form>
);

catalogAdminRoutes.get("/brands", requireAdmin("products.manage"), async (c) => {
  const all = await listBrands(db(c));
  return page(
    c,
    "البراندات",
    <div class="grid gap-8">
      {c.req.query("saved") ? <Alert tone="success">اتحفظ.</Alert> : null}
      <Table
        head={["البراند", "بالإنجليزي", "الترتيب"]}
        empty="مفيش براندات لسه."
        rows={all.map((b) => [
          <a class="font-semibold underline" href={`/admin/brands/${b.id}`}>
            {b.nameAr}
          </a>,
          <span dir="ltr">{b.nameEn}</span>,
          String(b.sort),
        ])}
      />
      <Card title="براند جديد">
        <BrandForm action="/admin/brands" raw={{}} />
      </Card>
    </div>,
  );
});

async function handleBrandSave(c: Context<AppEnv>, id: string | null) {
  const { raw } = await readForm(c);
  const action = id ? `/admin/brands/${id}` : "/admin/brands";
  const fail = (error: string) =>
    page(c, id ? "تعديل براند" : "براند جديد", <BrandForm {...{ action, raw, error }} />);
  const parsed = brandSchema.safeParse(raw);
  if (!parsed.success) return fail(firstError(parsed.error));
  const input = parsed.data;
  try {
    const saved = await saveBrand(db(c), id, {
      ...input,
      slugAr: safeSlug(input.slugAr, input.nameAr),
      slugEn: safeSlug(input.slugEn, input.nameEn),
    });
    await audit(c, "catalog.brand_saved", "brand", saved);
    return c.redirect("/admin/brands?saved=1", 303);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(DUPLICATE);
    throw err;
  }
}

catalogAdminRoutes.post("/brands", requireAdmin("products.manage"), (c) =>
  handleBrandSave(c, null),
);

catalogAdminRoutes.get("/brands/:id", requireAdmin("products.manage"), async (c) => {
  const b = (await listBrands(db(c))).find((x) => x.id === c.req.param("id"));
  if (!b) return c.notFound();
  const raw: Raw = {};
  for (const [k, val] of Object.entries(b)) if (typeof val === "string") raw[k] = val;
  raw.sort = String(b.sort);
  return page(
    c,
    `تعديل: ${b.nameAr}`,
    <Card>
      <BrandForm action={`/admin/brands/${b.id}`} raw={raw} />
    </Card>,
  );
});

catalogAdminRoutes.post("/brands/:id", requireAdmin("products.manage"), async (c) => {
  const id = c.req.param("id");
  if (!(await listBrands(db(c))).some((x) => x.id === id)) return c.notFound();
  return handleBrandSave(c, id);
});
