import { Hono, type Context } from "hono";
import type { Child } from "hono/jsx";
import { drizzle } from "drizzle-orm/d1";
import { t } from "../../i18n";
import { formatDateTime, formatGregorianDate, formatHijriDate } from "../../lib/dates";
import { formatAmount, halalas } from "../../lib/money";
import { lineTotals } from "../../lib/vat";
import { Alert, Badge, Button, Card, Field, LinkButton, Price, Table } from "../../ui/components";
import { AdminLayout } from "../../ui/layout";
import type { AdminContext, AppEnv } from "../../types";
import { recentAudit } from "../audit/service";
import { requireAdmin } from "../auth/middleware";
import { can, type Permission } from "./rbac";

const m = t("ar");

const NAV: readonly { href: string; label: string; permission: Permission }[] = [
  { href: "/admin", label: m.dashboard, permission: "dashboard.view" },
  { href: "/admin/activity", label: m.activity, permission: "activity.view" },
  { href: "/admin/styleguide", label: m.styleguide, permission: "styleguide.view" },
];

function page(c: Context<AppEnv>, title: string, content: Child) {
  const admin = c.get("admin") as AdminContext;
  const path = c.req.path;
  return c.html(
    <AdminLayout
      locale="ar"
      title={`${title} · ${m.adminTitle}`}
      noindex
      userName={admin.name}
      roleLabel={m.roles[admin.role]}
      nav={NAV.filter((n) => can(admin.role, n.permission)).map((n) => ({
        href: n.href,
        label: n.label,
        active: n.href === path,
      }))}
    >
      <h1 class="mb-6 text-2xl font-bold">{title}</h1>
      {content}
    </AdminLayout>,
  );
}

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.get("/", requireAdmin("dashboard.view"), (c) => {
  const admin = c.get("admin") as AdminContext;
  const now = Date.now();
  return page(
    c,
    m.dashboard,
    <div class="grid gap-6 md:grid-cols-2">
      <Card title={`${m.welcome}، ${admin.name}`}>
        <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt class="text-muted">{m.role}</dt>
          <dd>{m.roles[admin.role]}</dd>
          <dt class="text-muted">{m.today}</dt>
          <dd>
            {formatGregorianDate(now, "ar")} · {formatHijriDate(now, "ar")}
          </dd>
        </dl>
      </Card>
      <Card title="المرحلة 1أ: الأساس">
        <p class="text-sm leading-7 text-muted">
          لوحة التحكم جاهزة بالدخول والتحقق بخطوتين والصلاحيات وسجل النشاط. الكتالوج والطلبات
          بيتضافوا في المراحل الجاية.
        </p>
      </Card>
    </div>,
  );
});

adminRoutes.get("/activity", requireAdmin("activity.view"), async (c) => {
  const rows = await recentAudit(drizzle(c.env.DB));
  return page(
    c,
    m.activity,
    <Table
      head={[m.activityAt, m.activityActor, m.activityAction, m.activityEntity]}
      empty={m.noActivity}
      rows={rows.map((r) => [
        formatDateTime(r.at, "ar"),
        r.actorRole ? m.roles[r.actorRole as keyof typeof m.roles] : "—",
        r.action in m.actions ? (
          m.actions[r.action as keyof typeof m.actions]
        ) : (
          <code dir="ltr">{r.action}</code>
        ),
        r.entity ? `${r.entity}${r.entityId ? ` #${r.entityId}` : ""}` : "—",
      ])}
    />,
  );
});

/** دليل التصميم: كل مكوّنات الـ Design System في صفحة واحدة. */
adminRoutes.get("/styleguide", requireAdmin("styleguide.view"), (c) => {
  const sample = lineTotals({ unitPrice: halalas(64900), qty: 2, discount: halalas(5000) });
  const swatches = [
    ["ink", "bg-ink"],
    ["ink-soft", "bg-ink-soft"],
    ["muted", "bg-muted"],
    ["line", "bg-line"],
    ["surface-2", "bg-surface-2"],
    ["surface-3", "bg-surface-3"],
    ["gold", "bg-gold"],
    ["success", "bg-success"],
    ["danger", "bg-danger"],
    ["warning", "bg-warning"],
  ] as const;
  return page(
    c,
    m.styleguide,
    <div class="flex flex-col gap-6">
      <Card title="الألوان (الاتجاه A: كروم وأبيض)">
        <div class="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {swatches.map(([name, cls]) => (
            <div class="flex flex-col gap-2">
              <span class={`h-16 rounded-2xl border border-line ${cls}`} />
              <code dir="ltr" class="text-xs">
                {name}
              </code>
            </div>
          ))}
        </div>
      </Card>
      <Card title="الخطوط">
        <p class="text-4xl font-bold">خلاطات تليق ببيتك</p>
        <p class="text-2xl font-semibold">تسوّق حسب التشطيب</p>
        <p class="text-base leading-8">
          نص عادي: خلاط مطبخ بذراع واحد ورأس قابل للسحب، تشطيب كروم، كارتريدج سيراميك.
        </p>
        <p class="text-sm text-muted">نص ثانوي صغير · Latin text 0123456789</p>
      </Card>
      <Card title="الأزرار">
        <div class="flex flex-wrap gap-3">
          <Button>أضف إلى السلة</Button>
          <Button variant="secondary">اشترِ الآن</Button>
          <Button variant="ghost">إلغاء</Button>
          <Button variant="danger">حذف</Button>
          <Button disabled>غير متاح</Button>
          <LinkButton href="#" variant="secondary">
            رابط بشكل زرار
          </LinkButton>
        </div>
      </Card>
      <Card title="الحقول والتنبيهات">
        <div class="grid gap-4 md:grid-cols-2">
          <Field label="الاسم" name="sg-name" hint="كما يظهر في الفاتورة" />
          <Field
            label="رقم الجوال"
            name="sg-phone"
            inputmode="tel"
            dirOverride="ltr"
            error="رقم الجوال لازم يبدأ بـ 05"
            value="0412"
          />
        </div>
        <div class="mt-4 flex flex-col gap-3">
          <Alert>معلومة عامة</Alert>
          <Alert tone="success">تم حفظ التغييرات</Alert>
          <Alert tone="warning">المخزون منخفض</Alert>
          <Alert tone="danger">فشل الحفظ</Alert>
        </div>
        <div class="mt-4 flex flex-wrap gap-2">
          <Badge>جديد</Badge>
          <Badge tone="success">متوفر</Badge>
          <Badge tone="warning">كمية محدودة</Badge>
          <Badge tone="danger">نفد</Badge>
        </div>
      </Card>
      <Card title="السعر والضريبة (مثال حساب حقيقي من lib/vat)">
        <p class="mb-3 text-sm text-muted">قطعتين × 649.00، خصم 50.00، شامل الضريبة 15%:</p>
        <dl class="grid max-w-sm grid-cols-[1fr_auto] gap-y-2 text-sm">
          <dt>الإجمالي شامل الضريبة</dt>
          <dd>
            <Price amount={formatAmount(sample.gross)} currency="ر.س" />
          </dd>
          <dt>منها ضريبة القيمة المضافة</dt>
          <dd>
            <Price amount={formatAmount(sample.vat)} currency="ر.س" />
          </dd>
          <dt>الصافي قبل الضريبة</dt>
          <dd>
            <Price amount={formatAmount(sample.net)} currency="ر.س" />
          </dd>
        </dl>
      </Card>
      <Card title="الجداول">
        <Table
          head={["المنتج", "التشطيب", "الحالة"]}
          empty="لا يوجد"
          rows={[["[اسم المنتج]", "كروم", <Badge tone="success">متوفر</Badge>]]}
        />
      </Card>
    </div>,
  );
});
