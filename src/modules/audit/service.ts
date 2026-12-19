import { desc } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { auditLog } from "../../db/schema";
import type { AdminContext } from "../../types";

export interface AuditEntry {
  action: string;
  entity?: string;
  entityId?: string;
  /** أسماء حقول وIDs بس. ممنوع قيم شخصية (إيميل، جوال، عنوان) هنا. */
  meta?: Record<string, string | number | boolean | readonly string[]>;
}

export async function writeAudit(
  db: DrizzleD1Database,
  actor: Pick<AdminContext, "id" | "role"> | null,
  ipHash: string | null,
  entry: AuditEntry,
): Promise<void> {
  await db.insert(auditLog).values({
    at: Date.now(),
    actorId: actor?.id ?? null,
    actorRole: actor?.role ?? null,
    action: entry.action,
    entity: entry.entity ?? null,
    entityId: entry.entityId ?? null,
    ipHash,
    metaJson: entry.meta ? JSON.stringify(entry.meta) : null,
  });
}

export async function recentAudit(db: DrizzleD1Database, limit = 100) {
  return db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(limit);
}
