/**
 * Drizzle schema. المرحلة 1أ: الإدارة والأمان والنظام بس.
 * القواعد: المبالغ *_halalas INTEGER، الأوقات *_at INTEGER (UTC milliseconds)، الـ IDs نصية (UUID).
 * الـ ERD الكامل: docs/phase-0/02-erd-ar.md مع تعديلات docs/phase-0/03-review-ar.md.
 */
import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const ADMIN_ROLES = ["owner", "manager", "support", "supplier", "accountant"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const adminUsers = sqliteTable(
  "admin_users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: text("role", { enum: ADMIN_ROLES }).notNull(),
    passwordHash: text("password_hash").notNull(),
    // سر الـ TOTP متشفّر بـ AES-GCM (ENCRYPTION_KEY). null = لسه ما فعّلش التحقق بخطوتين.
    totpSecretEnc: text("totp_secret_enc"),
    totpLastCounter: integer("totp_last_counter"),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    lockedUntil: integer("locked_until"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    lastLoginAt: integer("last_login_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("admin_users_email_uq").on(t.email),
    check(
      "admin_users_role_ck",
      sql`${t.role} in ('owner','manager','support','supplier','accountant')`,
    ),
  ],
);

export const adminSessions = sqliteTable(
  "admin_sessions",
  {
    id: text("id").primaryKey(),
    // بنخزن SHA-256 للتوكن بس، والتوكن نفسه في الكوكي.
    tokenHash: text("token_hash").notNull(),
    adminUserId: text("admin_user_id")
      .notNull()
      .references(() => adminUsers.id, { onDelete: "cascade" }),
    // false = عدّى كلمة السر بس، ولسه محتاج كود الـ TOTP.
    mfaPassed: integer("mfa_passed", { mode: "boolean" }).notNull().default(false),
    // سر TOTP مؤقت (متشفّر) أثناء أول تفعيل، لحد ما المستخدم يأكده بكود صحيح.
    pendingTotpEnc: text("pending_totp_enc"),
    // عدد أكواد TOTP الغلط في الجلسة دي؛ عند الحد الجلسة بتتمسح (منع التخمين).
    totpFailures: integer("totp_failures").notNull().default(0),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    uniqueIndex("admin_sessions_token_uq").on(t.tokenHash),
    index("admin_sessions_user_idx").on(t.adminUserId),
  ],
);

/** محاولات الدخول (للحد من التخمين لكل IP على مدى طويل؛ الـ binding للـ burst بس). */
export const loginAttempts = sqliteTable(
  "login_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ipHash: text("ip_hash").notNull(),
    // HMAC للإيميل (مش الإيميل نفسه): بيكفي للحد لكل (حساب + IP) من غير ما نخزن بيانات شخصية.
    email: text("email"),
    success: integer("success", { mode: "boolean" }).notNull(),
    at: integer("at").notNull(),
  },
  (t) => [
    index("login_attempts_ip_at_idx").on(t.ipHash, t.at),
    index("login_attempts_email_at_idx").on(t.email, t.at),
  ],
);

/** سجل النشاط: append-only (trigger في الـ migration بيمنع UPDATE وDELETE). من غير بيانات شخصية. */
export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    at: integer("at").notNull(),
    actorId: text("actor_id"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    ipHash: text("ip_hash"),
    // أسماء الحقول اللي اتغيرت وIDs بس، مش القيم.
    metaJson: text("meta_json"),
  },
  (t) => [
    index("audit_log_at_idx").on(t.at),
    index("audit_log_entity_idx").on(t.entity, t.entityId),
  ],
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  updatedAt: integer("updated_at").notNull(),
  updatedBy: text("updated_by"),
});

/** عدّادات ذرّية (أرقام الطلبات والفواتير): UPDATE ... SET value = value + 1 RETURNING value */
export const counters = sqliteTable("counters", {
  name: text("name").primaryKey(),
  value: integer("value").notNull().default(0),
});
