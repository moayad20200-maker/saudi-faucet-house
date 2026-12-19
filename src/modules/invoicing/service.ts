/**
 * إصدار الفاتورة الضريبية المبسطة من snapshot الطلب (القرار 7):
 * رقم تسلسلي من غير فراغات، وhash للمستند اللي قبله، وQR بصيغة TLV.
 * الجدول append-only (trigger)، والتصحيح بإشعار دائن بس (هيتعمل مع المرتجعات في المرحلة 3).
 * الربط مع منصة "فاتورة" هيتضاف بعدين كـ InvoiceSubmitter منفصل من غير ما يغيّر الملف ده.
 */
import { desc, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { orderItems, orders, taxDocuments } from "../../db/commerce";
import { halalas, sum } from "../../lib/money";
import { lineTotals } from "../../lib/vat";
import { invoicingReady, type StoreSettings } from "../settings/service";
import { chainHash, GENESIS_HASH, zatcaQrBase64 } from "./zatca";

type Db = DrizzleD1Database & { $client: D1Database };

export interface InvoiceLine {
  readonly kind: "item" | "shipping" | "cod_fee";
  readonly nameAr: string;
  readonly nameEn: string;
  readonly sku: string | null;
  readonly qty: number;
  readonly unitPrice: number;
  readonly discount: number;
  readonly gross: number;
  readonly vat: number;
  readonly net: number;
}

export type IssueResult =
  | { ok: true; id: string; number: string; created: boolean }
  | { ok: false; reason: "not_ready" | "status" | "not_found" | "mismatch" };

export function invoiceNumber(seq: number): string {
  return `INV-${String(seq).padStart(6, "0")}`;
}

/** الفاتورة بتطلع لما الطلب يتسلّم (الدفع عند الاستلام = وقت التوريد والتحصيل). */
export async function issueInvoice(
  db: Db,
  orderId: string,
  settings: StoreSettings,
  actorId: string | null,
  now = Date.now(),
): Promise<IssueResult> {
  if (!invoicingReady(settings)) return { ok: false, reason: "not_ready" };
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) return { ok: false, reason: "not_found" };
  const [existing] = await db
    .select({ id: taxDocuments.id, number: taxDocuments.number })
    .from(taxDocuments)
    .where(eq(taxDocuments.orderId, orderId))
    .limit(1);
  if (existing) return { ok: true, ...existing, created: false };
  if (order.status !== "delivered") return { ok: false, reason: "status" };

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const lines: InvoiceLine[] = items.map((i) => ({
    kind: "item",
    nameAr: i.nameAr,
    nameEn: i.nameEn,
    sku: i.sku,
    qty: i.qty,
    unitPrice: i.unitPriceHalalas,
    discount: i.lineDiscountHalalas,
    gross: i.grossHalalas,
    vat: i.vatHalalas,
    net: i.netHalalas,
  }));
  for (const [kind, amount, ar, en] of [
    ["shipping", order.shippingHalalas, "الشحن", "Shipping"],
    ["cod_fee", order.codFeeHalalas, "رسوم الدفع عند الاستلام", "Cash on delivery fee"],
  ] as const) {
    if (amount <= 0) continue;
    const t = lineTotals({ unitPrice: halalas(amount), qty: 1 });
    lines.push({
      kind,
      nameAr: ar,
      nameEn: en,
      sku: null,
      qty: 1,
      unitPrice: amount,
      discount: 0,
      ...t,
    });
  }
  const total = sum(lines.map((l) => halalas(l.gross)));
  const vat = sum(lines.map((l) => halalas(l.vat)));
  // أمان: الفاتورة لازم تطابق الطلب بالهللة، وإلا ما بتطلعش.
  if (total !== order.totalHalalas || vat !== order.vatHalalas)
    return { ok: false, reason: "mismatch" };

  const sellerName = settings.sellerNameAr.trim();
  for (let attempt = 0; attempt < 3; attempt++) {
    const [last] = await db
      .select({ seq: taxDocuments.seq, hash: taxDocuments.hash })
      .from(taxDocuments)
      .orderBy(desc(taxDocuments.seq))
      .limit(1);
    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const id = crypto.randomUUID();
    const uuid = crypto.randomUUID();
    const number = invoiceNumber(seq);
    const qrBase64 = zatcaQrBase64({
      sellerName,
      vatNumber: settings.vatNumber,
      issuedAtMs: now,
      totalHalalas: total,
      vatHalalas: vat,
    });
    const row = {
      id,
      docType: "invoice" as const,
      seq,
      uuid,
      number,
      orderId,
      refDocumentId: null,
      issuedAt: now,
      sellerName,
      sellerVatNumber: settings.vatNumber,
      sellerCr: settings.crNumber || null,
      sellerAddress: settings.sellerAddress || null,
      buyerName: order.customerName,
      linesJson: JSON.stringify(lines),
      totalHalalas: total,
      vatHalalas: vat,
      netHalalas: total - vat,
      qrBase64,
      prevHash,
      issuedBy: actorId,
    };
    // نفس الدالة اللي verifyChain بتستخدمها، فالمحتوى المحسوب واحد في الحالتين
    const content = hashedContent(row, order.number);
    const hash = await chainHash(prevHash, content);
    try {
      await db.insert(taxDocuments).values({ ...row, hash });
      return { ok: true, id, number, created: true };
    } catch (err) {
      // فاتورتين في نفس اللحظة: الرقم أو الـ hash اتاخد، فنعيد بالرقم اللي بعده.
      const text = errorText(err);
      if (
        text.includes("tax_documents_one_invoice_uq") ||
        text.includes("tax_documents.order_id")
      ) {
        const [doc] = await db
          .select({ id: taxDocuments.id, number: taxDocuments.number })
          .from(taxDocuments)
          .where(eq(taxDocuments.orderId, orderId))
          .limit(1);
        if (doc) return { ok: true, ...doc, created: false };
      }
      if (text.includes("UNIQUE")) continue;
      throw err;
    }
  }
  throw new Error("could not allocate an invoice number");
}

export async function getDocument(db: Db, id: string) {
  const [row] = await db
    .select({ doc: taxDocuments, orderNumber: orders.number })
    .from(taxDocuments)
    .innerJoin(orders, eq(orders.id, taxDocuments.orderId))
    .where(eq(taxDocuments.id, id))
    .limit(1);
  if (!row) return null;
  return {
    ...row.doc,
    orderNumber: row.orderNumber,
    lines: JSON.parse(row.doc.linesJson) as InvoiceLine[],
  };
}

export async function invoiceForOrder(db: Db, orderId: string) {
  const [doc] = await db
    .select({ id: taxDocuments.id })
    .from(taxDocuments)
    .where(eq(taxDocuments.orderId, orderId))
    .limit(1);
  return doc ? getDocument(db, doc.id) : null;
}

function errorText(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current instanceof Error && depth < 4; depth++) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

/** نفس المحتوى اللي اتعمل له hash وقت الإصدار (لازم يفضل متطابق مع issueInvoice). */
/** كل الحقول اللي تفرق في المستند داخلة في الـ hash (أي تعديل فيها بيكسر السلسلة). */
function hashedContent(d: Omit<typeof taxDocuments.$inferSelect, "hash">, orderNumber: string) {
  return {
    docType: d.docType,
    seq: d.seq,
    uuid: d.uuid,
    number: d.number,
    orderId: d.orderId,
    orderNumber,
    refDocumentId: d.refDocumentId ?? null,
    issuedAt: d.issuedAt,
    seller: {
      name: d.sellerName,
      vat: d.sellerVatNumber,
      cr: d.sellerCr ?? "",
      address: d.sellerAddress ?? "",
    },
    buyer: d.buyerName,
    lines: JSON.parse(d.linesJson) as InvoiceLine[],
    total: d.totalHalalas,
    vat: d.vatHalalas,
    net: d.netHalalas,
    qr: d.qrBase64,
  };
}

/** التحقق من السلسلة كلها: الترتيب من غير فراغات، والربط، وإعادة حساب كل hash. */
export async function verifyChain(
  db: Db,
): Promise<{ ok: boolean; checked: number; brokenAt?: number }> {
  const rows = await db
    .select({ d: taxDocuments, orderNumber: orders.number })
    .from(taxDocuments)
    .innerJoin(orders, eq(orders.id, taxDocuments.orderId))
    .orderBy(taxDocuments.seq);
  let prev = GENESIS_HASH;
  for (const [i, { d, orderNumber }] of rows.entries()) {
    const expected = await chainHash(prev, hashedContent(d, orderNumber));
    if (d.seq !== i + 1 || d.prevHash !== prev || d.hash !== expected) {
      return { ok: false, checked: i, brokenAt: d.seq };
    }
    prev = d.hash;
  }
  return { ok: true, checked: rows.length };
}
