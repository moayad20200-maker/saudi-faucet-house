/**
 * إرسال أحداث الـ outbox (القرار 6): بتتكتب مع الطلب في نفس الـ batch، وبتتبعت بعد الرد (waitUntil)
 * ومن الـ Cron كل 5 دقايق كاحتياطي. كل قناة adapter، ولو مفاتيحها مش موجودة الحدث بيتعلّم "skipped".
 * دلوقتي: تيليجرام للمالك (مجاني). واتساب للعميل يدوي من اللوحة (رابط wa.me) لحد ما مزوّد يتعتمد.
 */
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { cities, orderItems, orders, outbox } from "../../db/commerce";
import { formatAmount, halalas } from "../../lib/money";

type Db = DrizzleD1Database & { $client: D1Database };

export interface Channels {
  readonly telegram: { token: string; chatId: string } | null;
  readonly siteUrl: string;
  readonly fetcher?: typeof fetch;
}

const MAX_ATTEMPTS = 8;
const LEASE_MS = 2 * 60_000;

export interface TelegramResult {
  readonly ok: boolean;
  readonly error?: string;
}

export async function sendTelegram(
  cfg: { token: string; chatId: string },
  text: string,
  fetcher: typeof fetch = fetch,
): Promise<TelegramResult> {
  const res = await fetcher(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: cfg.chatId, text, disable_web_page_preview: true }),
  });
  // ما بنسجلش رد تيليجرام كامل (ممكن يكون فيه بيانات)، الكود بس.
  return res.ok ? { ok: true } : { ok: false, error: `telegram ${String(res.status)}` };
}

export async function newOrderMessage(
  db: Db,
  orderId: string,
  siteUrl: string,
): Promise<string | null> {
  const [row] = await db
    .select({ o: orders, city: cities.nameAr })
    .from(orders)
    .innerJoin(cities, eq(cities.id, orders.cityId))
    .where(eq(orders.id, orderId))
    .limit(1);
  if (!row) return null;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const o = row.o;
  const lines = [
    `🛒 طلب جديد ${o.number}`,
    ...items.map((i) => `• ${i.nameAr} (${i.sku}) × ${String(i.qty)}`),
    `📍 ${row.city}`,
    `💰 ${formatAmount(halalas(o.totalHalalas))} ر.س — دفع عند الاستلام`,
  ];
  if (siteUrl) lines.push(`${siteUrl}/admin/orders/${o.id}`);
  return lines.join("\n");
}

type Outcome = { status: "done" | "skipped" } | { status: "retry"; error: string };

async function handle(db: Db, kind: string, payload: string, ch: Channels): Promise<Outcome> {
  if (kind === "order.placed") {
    if (!ch.telegram) return { status: "skipped" };
    const { orderId } = JSON.parse(payload) as { orderId: string };
    const text = await newOrderMessage(db, orderId, ch.siteUrl);
    if (!text) return { status: "skipped" };
    const r = await sendTelegram(ch.telegram, text, ch.fetcher);
    return r.ok ? { status: "done" } : { status: "retry", error: r.error ?? "send failed" };
  }
  // order.status_changed: رسائل العميل (SMS/واتساب) هتتربط لما المزوّد يتعتمد.
  return { status: "skipped" };
}

/** بياخد دفعة أحداث مستحقة، ويحجز كل واحد (lease) عشان الـ Cron والـ waitUntil ما يبعتوش نفس الحدث مرتين. */
export async function processOutbox(db: Db, ch: Channels, limit = 10, now = Date.now()) {
  const due = await db
    .select()
    .from(outbox)
    .where(and(eq(outbox.status, "pending"), lte(outbox.nextAttemptAt, now)))
    .orderBy(asc(outbox.nextAttemptAt))
    .limit(limit);
  let sent = 0;
  for (const ev of due) {
    const claimed = await db
      .update(outbox)
      .set({ attempts: ev.attempts + 1, nextAttemptAt: now + LEASE_MS })
      .where(
        and(eq(outbox.id, ev.id), eq(outbox.attempts, ev.attempts), eq(outbox.status, "pending")),
      )
      .returning({ id: outbox.id });
    if (claimed.length === 0) continue;
    let outcome: Outcome;
    try {
      outcome = await handle(db, ev.kind, ev.payload, ch);
    } catch (err) {
      outcome = {
        status: "retry",
        error: err instanceof Error ? err.message.slice(0, 200) : "error",
      };
    }
    if (outcome.status === "retry") {
      const attempts = ev.attempts + 1;
      await db
        .update(outbox)
        .set(
          attempts >= MAX_ATTEMPTS
            ? { status: "failed", lastError: outcome.error }
            : { lastError: outcome.error, nextAttemptAt: now + attempts * attempts * 60_000 },
        )
        .where(eq(outbox.id, ev.id));
    } else {
      if (outcome.status === "done") sent++;
      await db
        .update(outbox)
        .set({ status: outcome.status, doneAt: now, lastError: null })
        .where(eq(outbox.id, ev.id));
    }
  }
  return { checked: due.length, sent };
}

export async function failedEvents(db: Db) {
  return db
    .select()
    .from(outbox)
    .where(inArray(outbox.status, ["failed"]))
    .orderBy(asc(outbox.createdAt))
    .limit(50);
}

export function channelsFromEnv(env: {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  SITE_URL?: string;
}): Channels {
  return {
    telegram:
      env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID
        ? { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID }
        : null,
    siteUrl: (env.SITE_URL ?? "").replace(/\/+$/, ""),
  };
}
