/**
 * لوحة الطلبات: القائمة والتفاصيل وتغيير الحالة والتتبع والفاتورة وحظر الدفع عند الاستلام،
 * ومعاها إعدادات المتجر وأسعار الشحن والإجازات والكوبونات. فورمات HTML عادية.
 * المورّد بيشوف طلباته المؤكدة بس، ومن غير رقم الجوال كامل (صلاحية customers.view_full).
 */
import { Hono, type Context } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  coupons,
  holidays,
  ORDER_STATUSES,
  regions,
  shippingRates,
  type OrderStatus,
} from "../../db/commerce";
import { formatDateTime } from "../../lib/dates";
import { formatAmount, halalas, parseRiyals } from "../../lib/money";
import { formatSaudiMobile, whatsappLink } from "../../lib/phone";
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
import { can } from "../admin/rbac";
import { page } from "../admin/page";
import { writeAudit } from "../audit/service";
import { requireAdmin } from "../auth/middleware";
import { refreshProducts } from "../catalog/service";
import { km } from "../checkout/messages";
import { getDocument, issueInvoice, verifyChain } from "../invoicing/service";
import { InvoiceView } from "../invoicing/view";
import { channelsFromEnv, failedEvents, processOutbox } from "../notifications/service";
import { getSettings, invoicingReady, saveSettings, settingsSchema } from "../settings/service";
import {
  seesFullContact,
  adminOrder,
  allowedTransitions,
  canSeeOrder,
  listOrders,
  setCodBlocked,
  statusCounts,
  transitionOrder,
  updateTracking,
} from "./service";

export const ordersAdminRoutes = new Hono<AppEnv>();

const k = km("ar");
const db = (c: Context<AppEnv>) => drizzle(c.env.DB);
const admin = (c: Context<AppEnv>) => c.get("admin") as AdminContext;
const audit = (c: Context<AppEnv>, action: string, entity: string, entityId: string) =>
  writeAudit(db(c), admin(c), c.get("ipHash"), { action, entity, entityId });
const sar = (h: number | null) => (h === null ? "" : formatAmount(halalas(h)));
const isStatus = (s: string | undefined): s is OrderStatus =>
  ORDER_STATUSES.includes(s as OrderStatus);

const STATUS_TONE: Record<OrderStatus, "info" | "success" | "warning" | "danger"> = {
  new: "warning",
  confirmed: "info",
  preparing: "info",
  shipped: "info",
  delivered: "success",
  cancelled: "danger",
  failed_delivery: "danger",
  returned: "danger",
};

/** الجوال كامل لمن يشوف بيانات التواصل (القرار 10)، وإلا آخر 4 أرقام بس. */
const phoneFor = (role: AdminContext["role"], e164: string) =>
  seesFullContact(role) ? formatSaudiMobile(e164) : `•••• ${e164.slice(-4)}`;

/** الفواتير إجراء مالي: مش للمورّد حتى لو عنده orders.update. */
const canInvoice = (role: AdminContext["role"]) =>
  role !== "supplier" && (can(role, "finance.view") || can(role, "orders.update"));

/** شغل بعد الرد (الإشعارات وتحديث الكتالوج) من غير ما الموظف يستنى. */
async function inBackground(c: Context<AppEnv>, work: Promise<unknown>): Promise<void> {
  try {
    c.executionCtx.waitUntil(work.catch(() => undefined));
  } catch {
    await work.catch(() => undefined);
  }
}

async function readForm(c: Context<AppEnv>): Promise<Record<string, string>> {
  const body = await c.req.parseBody();
  return Object.fromEntries(
    Object.entries(body).map(([key, v]) => [key, typeof v === "string" ? v.trim() : ""]),
  );
}

function riyalsOrNull(v: string | undefined): number | null {
  if (!v) return null;
  return parseRiyals(v);
}

// ───────────────────────── الطلبات ─────────────────────────

ordersAdminRoutes.get("/orders", requireAdmin("orders.view"), async (c) => {
  const role = admin(c).role;
  const status = c.req.query("status");
  const q = c.req.query("q") ?? "";
  const pageNo = Number(c.req.query("page") ?? "1") || 1;
  const [list, counts] = await Promise.all([
    listOrders(db(c), {
      role,
      ...(isStatus(status) ? { status } : {}),
      q,
      page: pageNo,
      // البحث بجزء من الجوال يكشف الرقم المخفي، فمسموح بس لمن يشوفه كامل
      phoneSearch: seesFullContact(role),
    }),
    statusCounts(db(c)),
  ]);
  const visible = ORDER_STATUSES.filter((s) => canSeeOrder(role, s));
  const qs = (p: number) =>
    `?${new URLSearchParams({ ...(isStatus(status) ? { status } : {}), ...(q ? { q } : {}), page: String(p) }).toString()}`;
  return page(
    c,
    "الطلبات",
    <div class="grid gap-6">
      <nav class="flex flex-wrap gap-2 text-sm" aria-label="الحالات">
        <a
          href="/admin/orders"
          class={`rounded-pill border px-4 py-2 ${!isStatus(status) ? "border-ink bg-ink text-white" : "border-line-strong"}`}
        >
          الكل
        </a>
        {visible.map((s) => (
          <a
            href={`/admin/orders?status=${s}`}
            class={`rounded-pill border px-4 py-2 ${status === s ? "border-ink bg-ink text-white" : "border-line-strong"}`}
          >
            {k.statuses[s]} ({String(counts[s] ?? 0)})
          </a>
        ))}
      </nav>
      <form method="get" class="flex flex-wrap items-end gap-3">
        {isStatus(status) ? <input type="hidden" name="status" value={status} /> : null}
        <div class="min-w-64 flex-1">
          <Field label="بحث" name="q" value={q} placeholder="رقم الطلب أو الجوال" />
        </div>
        <Button type="submit" variant="secondary">
          بحث
        </Button>
      </form>
      <Table
        head={["الطلب", "التاريخ", "العميل", "المدينة", "الإجمالي", "الحالة"]}
        empty="مفيش طلبات."
        rows={list.rows.map(({ order: o, cityAr }) => [
          <a class="font-semibold underline" href={`/admin/orders/${o.id}`} dir="ltr">
            {o.number}
          </a>,
          formatDateTime(o.createdAt, "ar"),
          <span>
            {o.customerName}
            <br />
            <span class="text-muted" dir="ltr">
              {phoneFor(role, o.contactPhoneE164)}
            </span>
          </span>,
          cityAr,
          `${sar(o.totalHalalas)} ر.س`,
          <Badge tone={STATUS_TONE[o.status]}>{k.statuses[o.status]}</Badge>,
        ])}
      />
      {list.pages > 1 ? (
        <nav class="flex gap-3 text-sm">
          {list.page > 1 ? (
            <a class="underline" href={qs(list.page - 1)}>
              السابق
            </a>
          ) : null}
          <span>
            صفحة {String(list.page)} من {String(list.pages)}
          </span>
          {list.page < list.pages ? (
            <a class="underline" href={qs(list.page + 1)}>
              التالي
            </a>
          ) : null}
        </nav>
      ) : null}
    </div>,
  );
});

async function renderOrder(
  c: Context<AppEnv>,
  id: string,
  notice: { tone: "success" | "danger"; text: string } | null,
) {
  const me = admin(c);
  const data = await adminOrder(db(c), id, c.get("config").ENCRYPTION_KEY);
  if (!data || !canSeeOrder(me.role, data.order.status)) return c.notFound();
  const { order: o, items, history, address, documents, codBlocked } = data;
  const settings = await getSettings(db(c));
  const next = allowedTransitions(me.role, o.status);
  const full = seesFullContact(me.role);
  const waText = settings.whatsappConfirmTemplate
    .replaceAll("{name}", o.customerName)
    .replaceAll("{number}", o.number)
    .replaceAll("{total}", sar(o.totalHalalas));
  const invoice = documents.find((d) => d.docType === "invoice");
  return page(
    c,
    `طلب ${o.number}`,
    <div class="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div class="grid gap-6">
        {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
        <Card title="المنتجات">
          <Table
            head={["المنتج", "SKU", "الكمية", "السعر", "الإجمالي"]}
            empty="—"
            rows={items.map((i) => [
              i.nameAr,
              <span dir="ltr">{i.sku}</span>,
              String(i.qty),
              sar(i.unitPriceHalalas),
              sar(i.grossHalalas),
            ])}
          />
          <dl class="mt-4 grid grid-cols-[1fr_auto] gap-2 text-sm">
            <dt>المجموع</dt>
            <dd>{sar(o.subtotalHalalas)}</dd>
            {o.discountHalalas > 0 ? (
              <>
                <dt>الخصم</dt>
                <dd>-{sar(o.discountHalalas)}</dd>
              </>
            ) : null}
            <dt>الشحن</dt>
            <dd>{sar(o.shippingHalalas)}</dd>
            <dt>رسوم الدفع عند الاستلام</dt>
            <dd>{sar(o.codFeeHalalas)}</dd>
            <dt class="font-bold">الإجمالي (شامل الضريبة {sar(o.vatHalalas)})</dt>
            <dd class="font-bold">{sar(o.totalHalalas)} ر.س</dd>
          </dl>
        </Card>
        <Card title="سجل الحالات">
          <ol class="grid gap-2 text-sm">
            {history.map((h) => (
              <li>
                <Badge tone={STATUS_TONE[h.toStatus]}>{k.statuses[h.toStatus]}</Badge>{" "}
                <span class="text-muted">{formatDateTime(h.at, "ar")}</span>
                {h.reason ? <span> — {h.reason}</span> : null}
              </li>
            ))}
          </ol>
        </Card>
      </div>
      <aside class="grid content-start gap-6">
        <Card title="العميل">
          <p class="font-semibold">{o.customerName}</p>
          <p dir="ltr" class="text-end">
            {phoneFor(me.role, o.contactPhoneE164)}
          </p>
          {full && o.contactEmail ? (
            <p dir="ltr" class="text-end text-sm">
              {o.contactEmail}
            </p>
          ) : null}
          <p class="mt-2 text-sm">
            {data.region} · {data.city}
          </p>
          {address ? (
            <p class="text-sm">
              {address.district}، {address.street}
              {full
                ? `، مبنى ${address.buildingNo}، الرمز البريدي ${address.postalCode}${address.additionalNo ? `، إضافي ${address.additionalNo}` : ""}`
                : ""}
            </p>
          ) : (
            <Alert tone="warning">تعذّر فك تشفير العنوان.</Alert>
          )}
          {o.customerNote ? <p class="mt-2 text-sm">ملاحظة: {o.customerNote}</p> : null}
          {full ? (
            <p class="mt-4">
              <a
                class="font-semibold underline"
                href={whatsappLink(o.contactPhoneE164, waText)}
                target="_blank"
                rel="noopener"
              >
                رسالة تأكيد على واتساب
              </a>
            </p>
          ) : null}
          {can(me.role, "orders.update") && can(me.role, "customers.view_full") ? (
            <form method="post" action={`/admin/orders/${o.id}/cod-block`} class="mt-4">
              <input type="hidden" name="blocked" value={codBlocked ? "0" : "1"} />
              <Button type="submit" variant="secondary">
                {codBlocked ? "إلغاء حظر الدفع عند الاستلام" : "حظر الدفع عند الاستلام لهذا الرقم"}
              </Button>
            </form>
          ) : null}
        </Card>
        <Card title="الحالة">
          <p class="mb-4">
            <Badge tone={STATUS_TONE[o.status]}>{k.statuses[o.status]}</Badge>
          </p>
          {next.length > 0 ? (
            <form method="post" action={`/admin/orders/${o.id}/status`} class="grid gap-3">
              <input type="hidden" name="from" value={o.status} />
              <SelectField
                label="الحالة الجديدة"
                name="to"
                options={next.map((s) => ({ value: s, label: k.statuses[s] }))}
              />
              {next.includes("shipped") ? (
                <>
                  <Field label="شركة الشحن" name="carrier" value={o.carrier ?? ""} maxlength={60} />
                  <Field
                    label="رقم التتبع"
                    name="trackingNumber"
                    value={o.trackingNumber ?? ""}
                    dirOverride="ltr"
                    maxlength={60}
                  />
                </>
              ) : null}
              <Field label="السبب / ملاحظة (اختياري)" name="reason" maxlength={300} />
              <Button type="submit">تحديث الحالة</Button>
            </form>
          ) : (
            <p class="text-sm text-muted">مفيش تغييرات متاحة لصلاحيتك.</p>
          )}
          {["shipped", "failed_delivery", "delivered"].includes(o.status) &&
          can(me.role, "orders.update") ? (
            <form method="post" action={`/admin/orders/${o.id}/tracking`} class="mt-4 grid gap-3">
              <Field label="شركة الشحن" name="carrier" value={o.carrier ?? ""} maxlength={60} />
              <Field
                label="رقم التتبع"
                name="trackingNumber"
                value={o.trackingNumber ?? ""}
                dirOverride="ltr"
                maxlength={60}
              />
              <Button type="submit" variant="secondary">
                حفظ التتبع
              </Button>
            </form>
          ) : null}
        </Card>
        {canInvoice(me.role) ? (
          <Card title="الفاتورة الضريبية">
            {invoice ? (
              <LinkButton href={`/admin/documents/${invoice.id}`} variant="secondary">
                عرض {invoice.number}
              </LinkButton>
            ) : o.status === "delivered" ? (
              invoicingReady(settings) ? (
                <form method="post" action={`/admin/orders/${o.id}/invoice`}>
                  <Button type="submit">إصدار الفاتورة</Button>
                </form>
              ) : (
                <Alert tone="warning">
                  أكمل اسم البائع والرقم الضريبي في الإعدادات علشان الفواتير تصدر.
                </Alert>
              )
            ) : (
              <p class="text-sm text-muted">الفاتورة بتصدر بعد التسليم.</p>
            )}
          </Card>
        ) : null}
      </aside>
    </div>,
  );
}

ordersAdminRoutes.get("/orders/:id", requireAdmin("orders.view"), (c) =>
  renderOrder(c, c.req.param("id"), null),
);

ordersAdminRoutes.post("/orders/:id/status", requireAdmin("orders.update"), async (c) => {
  const id = c.req.param("id");
  const f = await readForm(c);
  const me = admin(c);
  if (!isStatus(f.from) || !isStatus(f.to))
    return renderOrder(c, id, { tone: "danger", text: "حالة غير صحيحة." });
  const data = await adminOrder(db(c), id, c.get("config").ENCRYPTION_KEY);
  if (!data || !canSeeOrder(me.role, data.order.status)) return c.notFound();
  if (f.to === "returned" && data.documents.some((d) => d.docType === "invoice")) {
    // المرتجع بعد الفاتورة محتاج إشعار دائن (المرحلة 3)، وإلا الضريبة تفضل محسوبة غلط
    return renderOrder(c, id, {
      tone: "danger",
      text: "الطلب عليه فاتورة ضريبية: المرتجع محتاج إشعار دائن، وده جاي في المرحلة 3.",
    });
  }
  const result = await transitionOrder(db(c), {
    orderId: id,
    from: f.from,
    to: f.to,
    actorId: me.id,
    role: me.role,
    reason: f.reason ? f.reason.slice(0, 300) : null,
    // الحقول مش موجودة في الفورم إلا مع "اتشحن": غيابها = سيب القيمة القديمة
    ...(f.carrier !== undefined ? { carrier: f.carrier.slice(0, 60) || null } : {}),
    ...(f.trackingNumber !== undefined
      ? { trackingNumber: f.trackingNumber.slice(0, 60) || null }
      : {}),
  });
  if (result !== "ok") {
    return renderOrder(c, id, {
      tone: "danger",
      text:
        result === "conflict"
          ? "الطلب اتغيّر من شاشة تانية. راجع حالته الحالية وحاول تاني."
          : "التغيير ده مش مسموح.",
    });
  }
  await audit(c, "orders.status_changed", "order", id);
  const work: Promise<unknown>[] = [
    processOutbox(db(c), channelsFromEnv({ ...c.env, SITE_URL: c.get("config").SITE_URL })),
  ];
  // المخزون اتغيّر (إلغاء/شحن/مرتجع): نحدّث "متوفر" في الكتالوج
  if (["cancelled", "shipped", "returned"].includes(f.to)) {
    work.push(refreshProducts(db(c), [...new Set(data.items.map((i) => i.productId))]));
  }
  await inBackground(c, Promise.all(work));
  // الفاتورة بتصدر تلقائياً مع التسليم لو بيانات البائع كاملة. لو فشلت، الحالة اتغيّرت خلاص
  // والموظف يقدر يصدرها بالزرار.
  if (f.to === "delivered") {
    try {
      const settings = await getSettings(db(c));
      if (invoicingReady(settings)) {
        const inv = await issueInvoice(db(c), id, settings, me.id);
        if (inv.ok && inv.created) await audit(c, "invoices.issued", "tax_document", inv.id);
      }
    } catch {
      return renderOrder(c, id, {
        tone: "danger",
        text: 'الحالة اتغيّرت، لكن الفاتورة ما صدرتش. اضغط "إصدار الفاتورة".',
      });
    }
  }
  return c.redirect(`/admin/orders/${id}`, 303);
});

ordersAdminRoutes.post("/orders/:id/tracking", requireAdmin("orders.update"), async (c) => {
  const id = c.req.param("id");
  const f = await readForm(c);
  const data = await adminOrder(db(c), id, c.get("config").ENCRYPTION_KEY);
  if (!data || !canSeeOrder(admin(c).role, data.order.status)) return c.notFound();
  await updateTracking(
    db(c),
    id,
    f.carrier?.slice(0, 60) || null,
    f.trackingNumber?.slice(0, 60) || null,
  );
  await audit(c, "orders.tracking_updated", "order", id);
  return c.redirect(`/admin/orders/${id}`, 303);
});

ordersAdminRoutes.post("/orders/:id/cod-block", requireAdmin("customers.view_full"), async (c) => {
  const id = c.req.param("id");
  if (!can(admin(c).role, "orders.update")) return c.text("ممنوع", 403);
  const f = await readForm(c);
  const data = await adminOrder(db(c), id, c.get("config").ENCRYPTION_KEY);
  if (!data) return c.notFound();
  await setCodBlocked(
    db(c),
    data.order.contactPhoneE164,
    f.blocked === "1",
    admin(c).id,
    `طلب ${data.order.number}`,
  );
  await audit(c, f.blocked === "1" ? "orders.cod_blocked" : "orders.cod_unblocked", "order", id);
  return c.redirect(`/admin/orders/${id}`, 303);
});

ordersAdminRoutes.post("/orders/:id/invoice", requireAdmin("orders.view"), async (c) => {
  const id = c.req.param("id");
  const me = admin(c);
  if (!canInvoice(me.role)) return c.text("ممنوع", 403);
  const result = await issueInvoice(db(c), id, await getSettings(db(c)), me.id);
  if (!result.ok) {
    const text = {
      not_ready: "أكمل بيانات البائع والرقم الضريبي في الإعدادات.",
      status: "الفاتورة بتصدر بعد التسليم بس.",
      not_found: "الطلب مش موجود.",
      mismatch: "إجماليات الطلب مش متطابقة. راجع الطلب قبل إصدار الفاتورة.",
    }[result.reason];
    return renderOrder(c, id, { tone: "danger", text });
  }
  if (result.created) await audit(c, "invoices.issued", "tax_document", result.id);
  return c.redirect(`/admin/documents/${result.id}`, 303);
});

ordersAdminRoutes.get("/documents/:id", requireAdmin("orders.view"), async (c) => {
  const me = admin(c);
  if (!canInvoice(me.role)) return c.text("ممنوع", 403);
  const doc = await getDocument(db(c), c.req.param("id"));
  if (!doc) return c.notFound();
  return page(c, `فاتورة ${doc.number}`, <InvoiceView doc={doc} orderNumber={doc.orderNumber} />);
});

// ───────────────────────── الإعدادات ─────────────────────────

const intField = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v && Number.isInteger(n) ? n : fallback;
};

async function renderSettings(
  c: Context<AppEnv>,
  notice: { tone: "success" | "danger"; text: string } | null,
) {
  const s = await getSettings(db(c));
  // التحقق من السلسلة بيقرا كل الفواتير، فبيشتغل بس لما المالك يطلبه (حد الـ CPU)
  const verify = c.req.query("verify") === "1";
  const [chain, failed] = await Promise.all([
    verify ? verifyChain(db(c)) : Promise.resolve(null),
    failedEvents(db(c)),
  ]);
  return page(
    c,
    "إعدادات المتجر",
    <form method="post" action="/admin/settings" class="grid max-w-3xl gap-6">
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      <Card title="بيانات البائع (تظهر في الفاتورة الضريبية)">
        <div class="grid gap-4 md:grid-cols-2">
          <Field
            label="اسم البائع بالعربي"
            name="sellerNameAr"
            value={s.sellerNameAr}
            maxlength={120}
          />
          <Field
            label="اسم البائع بالإنجليزي"
            name="sellerNameEn"
            value={s.sellerNameEn}
            maxlength={120}
          />
          <Field
            label="الرقم الضريبي (15 رقم)"
            name="vatNumber"
            value={s.vatNumber}
            dirOverride="ltr"
            inputmode="numeric"
            maxlength={15}
          />
          <Field
            label="السجل التجاري"
            name="crNumber"
            value={s.crNumber}
            dirOverride="ltr"
            maxlength={20}
          />
        </div>
        <div class="mt-4">
          <TextAreaField label="العنوان" name="sellerAddress" value={s.sellerAddress} rows={2} />
        </div>
        {!invoicingReady(s) ? (
          <div class="mt-4">
            <Alert tone="warning">الفواتير متوقفة لحد ما اسم البائع والرقم الضريبي يتكتبوا.</Alert>
          </div>
        ) : null}
      </Card>
      <Card title="الدفع عند الاستلام والشحن">
        <div class="grid gap-4 md:grid-cols-2">
          <CheckboxField
            label="الدفع عند الاستلام مفعّل"
            name="codEnabled"
            value="1"
            checked={s.codEnabled}
          />
          <span />
          <Field
            label="رسوم الدفع عند الاستلام (ر.س)"
            name="codFee"
            value={sar(s.codFeeHalalas)}
            inputmode="decimal"
          />
          <Field
            label="أقصى قيمة طلب للدفع عند الاستلام (ر.س، فاضي = بدون حد)"
            name="codMax"
            value={sar(s.codMaxHalalas)}
            inputmode="decimal"
          />
          <Field
            label="شحن مجاني من (ر.س، فاضي = لا يوجد)"
            name="freeShippingThreshold"
            value={sar(s.freeShippingThresholdHalalas)}
            inputmode="decimal"
          />
          <Field
            label="أيام التجهيز قبل الشحن"
            name="processingDays"
            value={String(s.processingDays)}
            inputmode="numeric"
          />
          <Field
            label="أقصى طلبات لنفس الجوال في اليوم"
            name="maxOrdersPerPhonePerDay"
            value={String(s.maxOrdersPerPhonePerDay)}
            inputmode="numeric"
          />
        </div>
      </Card>
      <Card title="الشروط وسياسة الاسترجاع">
        <div class="grid gap-4">
          <Field
            label="إصدار الشروط (غيّره لما تعدّل النص)"
            name="termsVersion"
            value={s.termsVersion}
            maxlength={20}
          />
          <TextAreaField label="الشروط والأحكام (عربي)" name="termsAr" value={s.termsAr} rows={6} />
          <TextAreaField
            label="Terms (English)"
            name="termsEn"
            value={s.termsEn}
            rows={6}
            dirOverride="ltr"
          />
          <TextAreaField
            label="سياسة الاسترجاع (عربي)"
            name="returnsAr"
            value={s.returnsAr}
            rows={6}
          />
          <TextAreaField
            label="Returns policy (English)"
            name="returnsEn"
            value={s.returnsEn}
            rows={6}
            dirOverride="ltr"
          />
          <TextAreaField
            label="رسالة تأكيد واتساب"
            name="whatsappConfirmTemplate"
            value={s.whatsappConfirmTemplate}
            rows={3}
            hint="المتغيرات: {name} و {number} و {total}"
          />
        </div>
        <p class="mt-3 text-sm text-muted">
          النصوص القانونية لازم يراجعها الشريك السعودي قبل الإطلاق.
        </p>
      </Card>
      <Button type="submit">حفظ الإعدادات</Button>
      <Card title="فحوصات">
        <p class="text-sm">
          سلسلة الفواتير:{" "}
          {chain === null ? (
            <a class="underline" href="/admin/settings?verify=1">
              افحص السلسلة
            </a>
          ) : chain.ok ? (
            `سليمة (${String(chain.checked)} فاتورة)`
          ) : (
            `فيها مشكلة عند الفاتورة رقم ${String(chain.brokenAt ?? 0)}`
          )}
        </p>
        <p class="text-sm">إشعارات فشلت نهائياً: {String(failed.length)}</p>
      </Card>
    </form>,
  );
}

ordersAdminRoutes.get("/settings", requireAdmin("settings.manage"), (c) => renderSettings(c, null));

ordersAdminRoutes.post("/settings", requireAdmin("settings.manage"), async (c) => {
  const f = await readForm(c);
  const current = await getSettings(db(c));
  let parsed;
  try {
    parsed = settingsSchema.safeParse({
      ...current,
      sellerNameAr: f.sellerNameAr ?? "",
      sellerNameEn: f.sellerNameEn ?? "",
      vatNumber: (f.vatNumber ?? "").replace(/\s/g, ""),
      crNumber: f.crNumber ?? "",
      sellerAddress: f.sellerAddress ?? "",
      codEnabled: f.codEnabled === "1",
      codFeeHalalas: riyalsOrNull(f.codFee) ?? 0,
      codMaxHalalas: riyalsOrNull(f.codMax),
      freeShippingThresholdHalalas: riyalsOrNull(f.freeShippingThreshold),
      processingDays: intField(f.processingDays, current.processingDays),
      maxOrdersPerPhonePerDay: intField(f.maxOrdersPerPhonePerDay, current.maxOrdersPerPhonePerDay),
      termsVersion: f.termsVersion || current.termsVersion,
      termsAr: f.termsAr ?? "",
      termsEn: f.termsEn ?? "",
      returnsAr: f.returnsAr ?? "",
      returnsEn: f.returnsEn ?? "",
      whatsappConfirmTemplate: f.whatsappConfirmTemplate || current.whatsappConfirmTemplate,
    });
  } catch {
    return renderSettings(c, { tone: "danger", text: "اكتب المبالغ بالريال، مثلاً 15 أو 15.50" });
  }
  if (!parsed.success) {
    return renderSettings(c, {
      tone: "danger",
      text: parsed.error.issues[0]?.message ?? "البيانات غير صحيحة",
    });
  }
  await saveSettings(db(c), parsed.data, admin(c).id);
  await audit(c, "settings.saved", "settings", "store");
  return renderSettings(c, { tone: "success", text: "اتحفظت الإعدادات." });
});

// ───────────────────────── الشحن والإجازات ─────────────────────────

async function renderShipping(
  c: Context<AppEnv>,
  notice: { tone: "success" | "danger"; text: string } | null,
) {
  const [regs, rates, days] = await Promise.all([
    db(c).select().from(regions).orderBy(asc(regions.sort)),
    db(c).select().from(shippingRates),
    db(c).select().from(holidays).orderBy(asc(holidays.date)),
  ]);
  const byRegion = new Map(rates.map((r) => [r.regionId, r]));
  return page(
    c,
    "الشحن",
    <div class="grid gap-6">
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      <Alert>
        السعر = الأساسي (لأول كيلو) + سعر كل كيلو زيادة. المنطقة اللي مالهاش سعر مفعّل، العميل فيها
        ما يقدرش يطلب.
      </Alert>
      <Table
        head={["المنطقة", "الأساسي (ر.س)", "كل كيلو (ر.س)", "أقل أيام", "أقصى أيام", "مفعّل", ""]}
        empty="—"
        rows={regs.map((r) => {
          const rate = byRegion.get(r.id);
          const fid = `rate-${r.id}`;
          return [
            r.nameAr,
            <input
              form={fid}
              name="base"
              value={rate ? sar(rate.baseHalalas) : ""}
              inputmode="decimal"
              class="w-24 rounded-lg border border-line-strong px-2 py-2"
              aria-label={`الأساسي ${r.nameAr}`}
            />,
            <input
              form={fid}
              name="perKg"
              value={rate ? sar(rate.perKgHalalas) : "0"}
              inputmode="decimal"
              class="w-24 rounded-lg border border-line-strong px-2 py-2"
              aria-label={`كل كيلو ${r.nameAr}`}
            />,
            <input
              form={fid}
              name="minDays"
              value={rate ? String(rate.minDays) : "1"}
              inputmode="numeric"
              class="w-16 rounded-lg border border-line-strong px-2 py-2"
              aria-label={`أقل أيام ${r.nameAr}`}
            />,
            <input
              form={fid}
              name="maxDays"
              value={rate ? String(rate.maxDays) : "3"}
              inputmode="numeric"
              class="w-16 rounded-lg border border-line-strong px-2 py-2"
              aria-label={`أقصى أيام ${r.nameAr}`}
            />,
            <input
              form={fid}
              type="checkbox"
              name="active"
              value="1"
              checked={rate?.active ?? false}
              class="size-5 accent-ink"
              aria-label={`مفعّل ${r.nameAr}`}
            />,
            <form id={fid} method="post" action="/admin/shipping">
              <input type="hidden" name="regionId" value={r.id} />
              <Button type="submit" variant="secondary">
                حفظ
              </Button>
            </form>,
          ];
        })}
      />
      <Card title="الإجازات الرسمية (ما بتتحسبش في أيام التوصيل)">
        <form method="post" action="/admin/holidays" class="flex flex-wrap items-end gap-3">
          <Field label="التاريخ" name="date" type="date" />
          <Field label="الاسم" name="nameAr" maxlength={60} />
          <Button type="submit" variant="secondary">
            إضافة
          </Button>
        </form>
        <ul class="mt-4 grid gap-2 text-sm">
          {days.map((d) => (
            <li class="flex items-center gap-3">
              <span dir="ltr">{d.date}</span> {d.nameAr}
              <form method="post" action="/admin/holidays">
                <input type="hidden" name="date" value={d.date} />
                <input type="hidden" name="remove" value="1" />
                <button type="submit" class="text-danger underline">
                  حذف
                </button>
              </form>
            </li>
          ))}
        </ul>
      </Card>
    </div>,
  );
}

ordersAdminRoutes.get("/shipping", requireAdmin("settings.manage"), (c) => renderShipping(c, null));

ordersAdminRoutes.post("/shipping", requireAdmin("settings.manage"), async (c) => {
  const f = await readForm(c);
  const schema = z.object({
    regionId: z.string().min(1).max(40),
    base: z.number().int().min(0).max(10_000_000),
    perKg: z.number().int().min(0).max(1_000_000),
    minDays: z.number().int().min(0).max(60),
    maxDays: z.number().int().min(0).max(60),
  });
  let parsed;
  try {
    parsed = schema.safeParse({
      regionId: f.regionId,
      base: parseRiyals(f.base ?? ""),
      perKg: riyalsOrNull(f.perKg) ?? 0,
      minDays: Number(f.minDays),
      maxDays: Number(f.maxDays),
    });
  } catch {
    return renderShipping(c, { tone: "danger", text: "اكتب السعر بالريال، مثلاً 25 أو 25.50" });
  }
  if (!parsed.success || parsed.data.maxDays < parsed.data.minDays) {
    return renderShipping(c, {
      tone: "danger",
      text: "راجع الأرقام: الأيام صحيحة وأقصى أيام ≥ أقل أيام.",
    });
  }
  const [region] = await db(c)
    .select({ id: regions.id })
    .from(regions)
    .where(eq(regions.id, parsed.data.regionId));
  if (!region) return renderShipping(c, { tone: "danger", text: "منطقة غير معروفة." });
  const values = {
    baseHalalas: parsed.data.base,
    perKgHalalas: parsed.data.perKg,
    minDays: parsed.data.minDays,
    maxDays: parsed.data.maxDays,
    active: f.active === "1",
    updatedAt: Date.now(),
  };
  await db(c)
    .insert(shippingRates)
    .values({ regionId: region.id, ...values })
    .onConflictDoUpdate({ target: shippingRates.regionId, set: values });
  await audit(c, "shipping.rate_saved", "region", region.id);
  return renderShipping(c, { tone: "success", text: "اتحفظ سعر الشحن." });
});

ordersAdminRoutes.post("/holidays", requireAdmin("settings.manage"), async (c) => {
  const f = await readForm(c);
  const date = f.date ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
    return renderShipping(c, { tone: "danger", text: "تاريخ غير صحيح." });
  if (f.remove === "1") {
    await db(c).delete(holidays).where(eq(holidays.date, date));
  } else {
    await db(c)
      .insert(holidays)
      .values({ date, nameAr: (f.nameAr ?? "").slice(0, 60) || "إجازة" })
      .onConflictDoNothing();
  }
  await audit(c, "shipping.holidays_saved", "holiday", date);
  return c.redirect("/admin/shipping", 303);
});

// ───────────────────────── الكوبونات ─────────────────────────

async function renderCoupons(
  c: Context<AppEnv>,
  notice: { tone: "success" | "danger"; text: string } | null,
) {
  const rows = await db(c).select().from(coupons).orderBy(desc(coupons.createdAt)).limit(200);
  return page(
    c,
    "الكوبونات",
    <div class="grid gap-6">
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      <Table
        head={["الكود", "الخصم", "الاستخدام", "الحد الأدنى", "الحالة", ""]}
        empty="مفيش كوبونات."
        rows={rows.map((cp) => [
          <span dir="ltr" class="font-semibold">
            {cp.code}
          </span>,
          cp.kind === "percent"
            ? `${String((cp.valueBp ?? 0) / 100)}%${cp.maxDiscountHalalas ? ` (حد ${sar(cp.maxDiscountHalalas)})` : ""}`
            : `${sar(cp.valueHalalas)} ر.س`,
          `${String(cp.usedCount)}${cp.maxUses ? ` / ${String(cp.maxUses)}` : ""}`,
          cp.minSubtotalHalalas ? sar(cp.minSubtotalHalalas) : "—",
          <Badge tone={cp.active ? "success" : "info"}>{cp.active ? "مفعّل" : "متوقف"}</Badge>,
          <form method="post" action={`/admin/coupons/${cp.id}/toggle`}>
            <Button type="submit" variant="secondary">
              {cp.active ? "إيقاف" : "تفعيل"}
            </Button>
          </form>,
        ])}
      />
      <Card title="كوبون جديد">
        <form method="post" action="/admin/coupons" class="grid gap-4 md:grid-cols-3">
          <Field label="الكود" name="code" required dirOverride="ltr" maxlength={30} />
          <SelectField
            label="النوع"
            name="kind"
            options={[
              { value: "percent", label: "نسبة %" },
              { value: "fixed", label: "مبلغ ثابت (ر.س)" },
            ]}
          />
          <Field label="القيمة" name="value" required inputmode="decimal" />
          <Field label="أقصى خصم للنسبة (ر.س، اختياري)" name="maxDiscount" inputmode="decimal" />
          <Field label="الحد الأدنى للطلب (ر.س، اختياري)" name="minSubtotal" inputmode="decimal" />
          <Field label="عدد مرات الاستخدام (اختياري)" name="maxUses" inputmode="numeric" />
          <Field label="لكل جوال (اختياري)" name="perPhoneLimit" inputmode="numeric" />
          <Field label="يبدأ (اختياري)" name="startsAt" type="date" />
          <Field label="ينتهي (اختياري)" name="endsAt" type="date" />
          <div class="md:col-span-3">
            <Button type="submit">إضافة الكوبون</Button>
          </div>
        </form>
      </Card>
    </div>,
  );
}

ordersAdminRoutes.get("/coupons", requireAdmin("settings.manage"), (c) => renderCoupons(c, null));

/** "YYYY-MM-DD" بتوقيت الرياض ← بداية/نهاية اليوم UTC بالملي ثانية. */
const riyadhDayMs = (d: string | undefined, end: boolean) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(d)
    ? Date.parse(`${d}T${end ? "23:59:59" : "00:00:00"}+03:00`)
    : null;

ordersAdminRoutes.post("/coupons", requireAdmin("settings.manage"), async (c) => {
  const f = await readForm(c);
  const code = (f.code ?? "").toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) {
    return renderCoupons(c, { tone: "danger", text: "الكود من 3 لـ 30 حرف إنجليزي أو رقم." });
  }
  const optInt = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : null);
  let values;
  try {
    const percent = f.kind !== "fixed";
    const pct = Number(f.value);
    if (percent && !(pct > 0 && pct <= 90)) throw new RangeError("percent");
    const fixed = percent ? null : parseRiyals(f.value ?? "");
    if (!percent && !(fixed && fixed > 0)) throw new RangeError("fixed");
    values = {
      code,
      kind: percent ? ("percent" as const) : ("fixed" as const),
      valueBp: percent ? Math.round(pct * 100) : null,
      valueHalalas: fixed,
      maxDiscountHalalas: riyalsOrNull(f.maxDiscount),
      minSubtotalHalalas: riyalsOrNull(f.minSubtotal),
      maxUses: optInt(f.maxUses),
      perPhoneLimit: optInt(f.perPhoneLimit) ?? 1,
      startsAt: riyadhDayMs(f.startsAt, false),
      endsAt: riyadhDayMs(f.endsAt, true),
    };
  } catch {
    return renderCoupons(c, {
      tone: "danger",
      text: "راجع القيمة: النسبة من 1 لـ 90، والمبالغ بالريال.",
    });
  }
  const now = Date.now();
  const id = crypto.randomUUID();
  try {
    await db(c)
      .insert(coupons)
      .values({
        id,
        ...values,
        usedCount: 0,
        active: true,
        stackable: false,
        createdAt: now,
        updatedAt: now,
      });
  } catch {
    return renderCoupons(c, { tone: "danger", text: "الكود ده مستخدم قبل كده." });
  }
  await audit(c, "coupons.saved", "coupon", id);
  return renderCoupons(c, { tone: "success", text: `اتضاف الكوبون ${code}.` });
});

ordersAdminRoutes.post("/coupons/:id/toggle", requireAdmin("settings.manage"), async (c) => {
  const id = c.req.param("id");
  const [cp] = await db(c)
    .select({ active: coupons.active })
    .from(coupons)
    .where(eq(coupons.id, id));
  if (!cp) return c.notFound();
  await db(c)
    .update(coupons)
    .set({ active: !cp.active, updatedAt: Date.now() })
    .where(eq(coupons.id, id));
  await audit(c, "coupons.saved", "coupon", id);
  return c.redirect("/admin/coupons", 303);
});
