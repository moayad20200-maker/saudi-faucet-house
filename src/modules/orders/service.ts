/**
 * دورة حياة الطلب (PROMPT 4.8): جديد ← مؤكد ← جاري التجهيز ← اتشحن ← اتسلّم، ومعاها ملغي/فشل التوصيل/مرتجع.
 * كل تغيير batch واحد، وكل خطوة فيه مشروطة إن الحالة لسه زي ما الموظف شافها، فلو اتنين غيّروا
 * نفس الطلب في نفس اللحظة، التاني ما بيعملش أي أثر (مفيش فك حجز مرتين أو خصم مخزون مرتين).
 */
import { and, count, desc, eq, inArray, isNull, like, or, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
  cities,
  codBlocklist,
  orderDiscounts,
  orderItems,
  orderStatusHistory,
  orders,
  regions,
  taxDocuments,
  type OrderStatus,
} from "../../db/commerce";
import type { AdminRole } from "../../db/schema";
import { decryptField } from "../../lib/crypto";
import { can } from "../admin/rbac";
import type { NationalAddress } from "../checkout/service";

export type Db = DrizzleD1Database & { $client: D1Database };

export const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  new: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["shipped", "cancelled"],
  shipped: ["delivered", "failed_delivery"],
  failed_delivery: ["shipped", "returned"],
  delivered: ["returned"],
  cancelled: [],
  returned: [],
};

/** المورّد: يجهّز ويشحن بس (القرار 10). */
const SUPPLIER_TRANSITIONS: Partial<Record<OrderStatus, readonly OrderStatus[]>> = {
  confirmed: ["preparing"],
  preparing: ["shipped"],
};

/** الطلبات اللي المورّد يشوفها: اللي اتأكدت بس (الجديد لسه ما اتأكدش مع العميل). */
export const SUPPLIER_VISIBLE: readonly OrderStatus[] = ["confirmed", "preparing", "shipped"];

export function allowedTransitions(role: AdminRole, from: OrderStatus): readonly OrderStatus[] {
  if (role === "supplier") return SUPPLIER_TRANSITIONS[from] ?? [];
  if (role === "accountant") return [];
  return TRANSITIONS[from];
}

/** بيانات التواصل كاملة: صلاحية customers.view_full، والمورّد كمان عشان يشحن (القرار 10). */
export function seesFullContact(role: AdminRole): boolean {
  return role === "supplier" || can(role, "customers.view_full");
}

export function canSeeOrder(role: AdminRole, status: OrderStatus): boolean {
  return role !== "supplier" || SUPPLIER_VISIBLE.includes(status);
}

// ───────────────────────── القوائم والتفاصيل ─────────────────────────

export const ORDERS_PAGE_SIZE = 30;

export async function listOrders(
  db: Db,
  opts: { role: AdminRole; status?: OrderStatus; q?: string; page?: number; phoneSearch?: boolean },
) {
  const conds: SQL[] = [isNull(orders.deletedAt)];
  if (opts.role === "supplier") conds.push(inArray(orders.status, [...SUPPLIER_VISIBLE]));
  if (opts.status) conds.push(eq(orders.status, opts.status));
  const q = opts.q?.trim().replace(/[%_]/g, "");
  if (q) {
    const digits = q.replace(/\D/g, "");
    const byPhone =
      opts.phoneSearch !== false && digits.length >= 6
        ? [like(orders.contactPhoneE164, `%${digits.slice(-9)}%`)]
        : [];
    conds.push(or(like(orders.number, `%${q.toUpperCase()}%`), ...byPhone) as SQL);
  }
  const page = Math.max(1, opts.page ?? 1);
  const where = and(...conds);
  const [rows, total] = await Promise.all([
    db
      .select({ order: orders, cityAr: cities.nameAr })
      .from(orders)
      .innerJoin(cities, eq(cities.id, orders.cityId))
      .where(where)
      .orderBy(desc(orders.createdAt))
      .limit(ORDERS_PAGE_SIZE)
      .offset((page - 1) * ORDERS_PAGE_SIZE),
    db.select({ n: count() }).from(orders).where(where),
  ]);
  const n = total[0]?.n ?? 0;
  return { rows, total: n, page, pages: Math.max(1, Math.ceil(n / ORDERS_PAGE_SIZE)) };
}

export async function statusCounts(db: Db): Promise<Partial<Record<OrderStatus, number>>> {
  const rows = await db
    .select({ status: orders.status, n: count() })
    .from(orders)
    .where(isNull(orders.deletedAt))
    .groupBy(orders.status);
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

export async function adminOrder(db: Db, orderId: string, encryptionKey: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)))
    .limit(1);
  if (!order) return null;
  const [items, history, discounts, place, docs, blocked] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, orderId)),
    db
      .select()
      .from(orderStatusHistory)
      .where(eq(orderStatusHistory.orderId, orderId))
      .orderBy(orderStatusHistory.at),
    db.select().from(orderDiscounts).where(eq(orderDiscounts.orderId, orderId)),
    db
      .select({ city: cities.nameAr, region: regions.nameAr })
      .from(cities)
      .innerJoin(regions, eq(regions.id, cities.regionId))
      .where(eq(cities.id, order.cityId))
      .limit(1),
    db
      .select({ id: taxDocuments.id, number: taxDocuments.number, docType: taxDocuments.docType })
      .from(taxDocuments)
      .where(eq(taxDocuments.orderId, orderId)),
    db
      .select({ p: codBlocklist.phoneE164 })
      .from(codBlocklist)
      .where(eq(codBlocklist.phoneE164, order.contactPhoneE164))
      .limit(1),
  ]);
  let address: NationalAddress | null;
  try {
    address = JSON.parse(await decryptField(order.addressEnc, encryptionKey)) as NationalAddress;
  } catch {
    address = null; // مفتاح اتغيّر أو بيانات تالفة: بنعرض الطلب من غير العنوان بدل ما يقع
  }
  return {
    order,
    items,
    history,
    discounts,
    city: place[0]?.city ?? "",
    region: place[0]?.region ?? "",
    address,
    documents: docs,
    codBlocked: blocked.length > 0,
  };
}

// ───────────────────────── تغيير الحالة ─────────────────────────

export interface TransitionInput {
  readonly orderId: string;
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly actorId: string;
  readonly role: AdminRole;
  readonly reason: string | null;
  readonly carrier?: string | null;
  readonly trackingNumber?: string | null;
  readonly now?: number;
}

export type TransitionResult = "ok" | "not_allowed" | "conflict";

export async function transitionOrder(db: Db, t: TransitionInput): Promise<TransitionResult> {
  if (!allowedTransitions(t.role, t.from).includes(t.to)) return "not_allowed";
  const now = t.now ?? Date.now();
  const d1 = db.$client;
  // كل خطوة بتتنفّذ بس لو الطلب لسه في الحالة `from` (الـ batch transaction واحدة).
  const stillFrom = "EXISTS (SELECT 1 FROM orders WHERE id = ?1 AND status = ?2)";
  const statements: D1PreparedStatement[] = [];
  const reserved = t.from === "new" || t.from === "confirmed" || t.from === "preparing";

  if (t.to === "cancelled" && reserved) {
    statements.push(
      d1
        .prepare(
          `UPDATE product_variants SET reserved_qty = reserved_qty - (
             SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ?1 AND variant_id = product_variants.id
           ), updated_at = ?3
           WHERE id IN (SELECT variant_id FROM order_items WHERE order_id = ?1) AND ${stillFrom}`,
        )
        .bind(t.orderId, t.from, now),
    );
  }
  if (t.to === "cancelled") {
    // الكوبون بيرجع للعميل مع الإلغاء (العدّاد واستخدام الجوال)
    statements.push(
      d1
        .prepare(
          `UPDATE coupons SET used_count = used_count - 1, updated_at = ?3
           WHERE id IN (SELECT coupon_id FROM coupon_redemptions WHERE order_id = ?1) AND used_count > 0 AND ${stillFrom}`,
        )
        .bind(t.orderId, t.from, now),
      d1
        .prepare(`DELETE FROM coupon_redemptions WHERE order_id = ?1 AND ${stillFrom}`)
        .bind(t.orderId, t.from),
    );
  }
  if (t.to === "shipped" && t.from === "preparing") {
    // الشحن: القطعة خرجت فعلاً، فالمخزون والمحجوز الاتنين بيقلّوا، وبتتسجل حركة مخزون.
    statements.push(
      d1
        .prepare(
          `INSERT INTO inventory_movements (variant_id, delta, reason, ref_id, actor_id, at)
           SELECT variant_id, -SUM(qty), 'order_ship', ?1, ?4, ?3 FROM order_items
           WHERE order_id = ?1 AND ${stillFrom} GROUP BY variant_id`,
        )
        .bind(t.orderId, t.from, now, t.actorId),
      d1
        .prepare(
          `UPDATE product_variants SET
             stock_qty = stock_qty - (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ?1 AND variant_id = product_variants.id),
             reserved_qty = reserved_qty - (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ?1 AND variant_id = product_variants.id),
             updated_at = ?3
           WHERE id IN (SELECT variant_id FROM order_items WHERE order_id = ?1) AND ${stillFrom}`,
        )
        .bind(t.orderId, t.from, now),
    );
  }
  if (t.to === "returned") {
    // المرتجع رجع المخزن: المخزون بيزيد تاني.
    statements.push(
      d1
        .prepare(
          `INSERT INTO inventory_movements (variant_id, delta, reason, ref_id, actor_id, at)
           SELECT variant_id, SUM(qty), 'return', ?1, ?4, ?3 FROM order_items
           WHERE order_id = ?1 AND ${stillFrom} GROUP BY variant_id`,
        )
        .bind(t.orderId, t.from, now, t.actorId),
      d1
        .prepare(
          `UPDATE product_variants SET
             stock_qty = stock_qty + (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = ?1 AND variant_id = product_variants.id),
             updated_at = ?3
           WHERE id IN (SELECT variant_id FROM order_items WHERE order_id = ?1) AND ${stillFrom}`,
        )
        .bind(t.orderId, t.from, now),
    );
  }
  statements.push(
    d1
      .prepare(
        `INSERT INTO order_status_history (order_id, from_status, to_status, reason, actor_type, actor_id, at)
         SELECT ?1, ?2, ?5, ?6, 'admin', ?4, ?3 WHERE ${stillFrom}`,
      )
      .bind(t.orderId, t.from, now, t.actorId, t.to, t.reason),
    d1
      .prepare(
        `INSERT INTO outbox (id, kind, payload, status, attempts, next_attempt_at, created_at)
         SELECT ?5, 'order.status_changed', ?6, 'pending', 0, ?3, ?3 WHERE ${stillFrom}`,
      )
      .bind(
        t.orderId,
        t.from,
        now,
        t.actorId,
        crypto.randomUUID(),
        JSON.stringify({ orderId: t.orderId, from: t.from, to: t.to }),
      ),
  );
  // آخر خطوة: الحالة نفسها. لو اتغيّرت من حد تاني، changes = 0 وكل اللي فوق ما عملش حاجة.
  const update = db
    .update(orders)
    .set({
      status: t.to,
      statusChangedAt: now,
      updatedAt: now,
      ...(t.to === "delivered" ? { paymentStatus: "paid" as const } : {}),
      ...(t.carrier !== undefined ? { carrier: t.carrier } : {}),
      ...(t.trackingNumber !== undefined ? { trackingNumber: t.trackingNumber } : {}),
    })
    .where(and(eq(orders.id, t.orderId), eq(orders.status, t.from)))
    .toSQL();
  statements.push(d1.prepare(update.sql).bind(...update.params));

  const results = await d1.batch(statements);
  const last = results[results.length - 1];
  return (last?.meta.changes ?? 0) === 1 ? "ok" : "conflict";
}

/** رقم التتبع وشركة الشحن ممكن يتعدّلوا من غير تغيير الحالة (بعد الشحن). */
export async function updateTracking(
  db: Db,
  orderId: string,
  carrier: string | null,
  trackingNumber: string | null,
) {
  await db
    .update(orders)
    .set({ carrier, trackingNumber, updatedAt: Date.now() })
    .where(
      and(
        eq(orders.id, orderId),
        inArray(orders.status, ["shipped", "failed_delivery", "delivered"]),
      ),
    );
}

export async function setCodBlocked(
  db: Db,
  phoneE164: string,
  blocked: boolean,
  actorId: string,
  reason: string | null,
) {
  if (blocked) {
    await db
      .insert(codBlocklist)
      .values({ phoneE164, reason, createdAt: Date.now(), createdBy: actorId })
      .onConflictDoNothing();
  } else {
    await db.delete(codBlocklist).where(eq(codBlocklist.phoneE164, phoneE164));
  }
}

export async function listCodBlocklist(db: Db) {
  return db.select().from(codBlocklist).orderBy(desc(codBlocklist.createdAt)).limit(500);
}

/** عدد الطلبات الجديدة (للوحة الرئيسية). */
export async function newOrdersCount(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(orders)
    .where(and(eq(orders.status, "new"), isNull(orders.deletedAt)));
  return row?.n ?? 0;
}
