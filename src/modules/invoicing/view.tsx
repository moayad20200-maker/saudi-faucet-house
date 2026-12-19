/**
 * عرض الفاتورة الضريبية المبسطة (عربي + إنجليزي في نفس الصفحة) وقابلة للطباعة/الحفظ PDF من المتصفح.
 * الـ QR بيترسم SVG من مصفوفة (مكتبة uqr) جوه JSX، من غير أي HTML خام.
 */
import { encode } from "uqr";
import { formatDateTime, formatHijriDate } from "../../lib/dates";
import { formatAmount, halalas } from "../../lib/money";
import type { getDocument } from "./service";

type Doc = NonNullable<Awaited<ReturnType<typeof getDocument>>>;

export const QrCode = ({ text, label }: { text: string; label: string }) => {
  const { data, size } = encode(text, { ecc: "M", border: 2 });
  let d = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) d += `M${String(x)} ${String(y)}h1v1h-1z`;
    });
  });
  return (
    <svg
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      role="img"
      aria-label={label}
      class="h-40 w-40 bg-white text-ink"
      shape-rendering="crispEdges"
    >
      <path d={d} fill="currentColor" />
    </svg>
  );
};

const amount = (h: number) => formatAmount(halalas(h));

export const InvoiceView = ({ doc, orderNumber }: { doc: Doc; orderNumber: string }) => (
  <article class="invoice mx-auto max-w-3xl rounded-card border border-line bg-surface p-6 md:p-10">
    <header class="mb-8 flex flex-wrap items-start justify-between gap-6 border-b border-line pb-6">
      <div>
        <h1 class="text-2xl font-bold">فاتورة ضريبية مبسطة</h1>
        <p class="text-sm text-muted" lang="en" dir="ltr">
          Simplified Tax Invoice
        </p>
        <dl class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt class="text-muted">رقم الفاتورة / Invoice no.</dt>
          <dd dir="ltr">{doc.number}</dd>
          <dt class="text-muted">رقم الطلب / Order</dt>
          <dd dir="ltr">{orderNumber}</dd>
          <dt class="text-muted">تاريخ الإصدار / Issued</dt>
          <dd>
            {formatDateTime(doc.issuedAt, "ar")} ({formatHijriDate(doc.issuedAt, "ar")})
          </dd>
        </dl>
      </div>
      <QrCode text={doc.qrBase64} label="رمز الفاتورة الإلكترونية" />
    </header>
    <section class="mb-8 grid gap-6 md:grid-cols-2">
      <div>
        <h2 class="mb-2 text-sm font-semibold text-muted">البائع / Seller</h2>
        <p class="font-semibold">{doc.sellerName}</p>
        <p class="text-sm">
          الرقم الضريبي / VAT: <span dir="ltr">{doc.sellerVatNumber}</span>
        </p>
        {doc.sellerCr ? (
          <p class="text-sm">
            السجل التجاري / CR: <span dir="ltr">{doc.sellerCr}</span>
          </p>
        ) : null}
        {doc.sellerAddress ? <p class="text-sm text-muted">{doc.sellerAddress}</p> : null}
      </div>
      <div>
        <h2 class="mb-2 text-sm font-semibold text-muted">العميل / Customer</h2>
        <p class="font-semibold">{doc.buyerName}</p>
      </div>
    </section>
    <div class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-line text-start text-muted">
            <th class="py-2 text-start font-semibold">البند / Item</th>
            <th class="py-2 text-center font-semibold">الكمية / Qty</th>
            <th class="py-2 text-end font-semibold">قبل الضريبة / Net</th>
            <th class="py-2 text-end font-semibold">الضريبة 15% / VAT</th>
            <th class="py-2 text-end font-semibold">الإجمالي / Total</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l) => (
            <tr class="border-b border-line">
              <td class="py-2">
                {l.nameAr}
                <span class="block text-xs text-muted" lang="en" dir="ltr">
                  {l.nameEn}
                  {l.sku ? ` · ${l.sku}` : ""}
                </span>
                {l.discount > 0 ? (
                  <span class="block text-xs text-muted">خصم / Discount: {amount(l.discount)}</span>
                ) : null}
              </td>
              <td class="py-2 text-center">{String(l.qty)}</td>
              <td class="py-2 text-end" dir="ltr">
                {amount(l.net)}
              </td>
              <td class="py-2 text-end" dir="ltr">
                {amount(l.vat)}
              </td>
              <td class="py-2 text-end" dir="ltr">
                {amount(l.gross)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <dl class="ms-auto mt-6 grid max-w-xs grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
      <dt class="text-muted">الإجمالي قبل الضريبة / Total excl. VAT</dt>
      <dd dir="ltr">{amount(doc.netHalalas)}</dd>
      <dt class="text-muted">ضريبة القيمة المضافة 15% / VAT</dt>
      <dd dir="ltr">{amount(doc.vatHalalas)}</dd>
      <dt class="font-bold">الإجمالي شامل الضريبة / Total</dt>
      <dd class="font-bold" dir="ltr">
        {amount(doc.totalHalalas)} SAR
      </dd>
    </dl>
    <p class="mt-8 text-xs text-muted">
      للطباعة أو الحفظ PDF استخدم أمر الطباعة في المتصفح. / Use your browser's print to save as PDF.
    </p>
  </article>
);
