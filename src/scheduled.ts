/**
 * الـ Cron (كل 5 دقايق): يبعت إشعارات الـ outbox اللي ما اتبعتتش وقت الطلب، ومرة كل ساعة
 * ينظّف السلات القديمة وسجل البحث (أقدم من 90 يوم).
 */
import { drizzle } from "drizzle-orm/d1";
import { lt } from "drizzle-orm";
import { searchLogs } from "./db/catalog";
import { carts } from "./db/commerce";
import type { Bindings } from "./env";
import { CART_TTL_S } from "./modules/checkout/service";
import { channelsFromEnv, processOutbox } from "./modules/notifications/service";

const DAY = 86_400_000;

export async function runScheduled(env: Bindings, scheduledTime: number): Promise<void> {
  const db = drizzle(env.DB);
  await processOutbox(db, channelsFromEnv(env), 25, scheduledTime);
  if (new Date(scheduledTime).getUTCMinutes() < 5) {
    // cart_items بتتمسح معاها (ON DELETE CASCADE)
    await db.delete(carts).where(lt(carts.updatedAt, scheduledTime - CART_TTL_S * 1000));
    await db.delete(searchLogs).where(lt(searchLogs.createdAt, scheduledTime - 90 * DAY));
  }
}
