import { and, count, eq, gt, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as OTPAuth from "otpauth";
import { adminSessions, adminUsers, loginAttempts } from "../../db/schema";
import type { AppConfig } from "../../env";
import {
  decryptField,
  encryptField,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "../../lib/crypto";
import type { AdminContext } from "../../types";

export const SESSION_COOKIE = "__Host-sfh_admin";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // أقصى عمر للجلسة
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000; // خروج تلقائي بعد ساعتين من غير نشاط
const PENDING_MFA_TTL_MS = 10 * 60 * 1000; // وقت إدخال كود الـ TOTP بعد كلمة السر
const LOCK_AFTER_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_ATTEMPTS = 20;
const TOTP_ISSUER = "Saudi Faucet House";

type Db = DrizzleD1Database;

export type LoginResult =
  | { ok: true; token: string; needsTotpSetup: boolean }
  | { ok: false; reason: "invalid" | "locked" | "rate_limited" };

let dummyHash: string | null = null;

export async function login(
  db: Db,
  config: AppConfig,
  input: { email: string; password: string; ipHash: string; userAgent: string | null },
): Promise<LoginResult> {
  const now = Date.now();
  const email = input.email.trim().toLowerCase();

  const recent = await db
    .select({ n: count() })
    .from(loginAttempts)
    .where(
      and(
        eq(loginAttempts.ipHash, input.ipHash),
        eq(loginAttempts.success, false),
        gt(loginAttempts.at, now - IP_WINDOW_MS),
      ),
    );
  if ((recent[0]?.n ?? 0) >= IP_MAX_ATTEMPTS) return { ok: false, reason: "rate_limited" };

  const [user] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);

  const record = (success: boolean) =>
    db.insert(loginAttempts).values({ ipHash: input.ipHash, email, success, at: now });

  if (!user?.isActive) {
    // نفس الوقت تقريباً سواء الإيميل موجود أو لأ، عشان ما نكشفش الحسابات.
    dummyHash ??= await hashPassword(
      "dummy-password",
      config.PASSWORD_PEPPER,
      config.PBKDF2_ITERATIONS,
    );
    await verifyPassword(input.password, config.PASSWORD_PEPPER, dummyHash);
    await record(false);
    return { ok: false, reason: "invalid" };
  }

  if (user.lockedUntil !== null && user.lockedUntil > now) {
    await record(false);
    return { ok: false, reason: "locked" };
  }

  const valid = await verifyPassword(input.password, config.PASSWORD_PEPPER, user.passwordHash);
  if (!valid) {
    await db.batch([
      db
        .update(adminUsers)
        .set({
          failedAttempts: sql`${adminUsers.failedAttempts} + 1`,
          lockedUntil: sql`CASE WHEN ${adminUsers.failedAttempts} + 1 >= ${LOCK_AFTER_FAILURES} THEN ${now + LOCK_MS} ELSE ${adminUsers.lockedUntil} END`,
          updatedAt: now,
        })
        .where(eq(adminUsers.id, user.id)),
      record(false),
    ]);
    return { ok: false, reason: "invalid" };
  }

  const token = randomToken();
  await db.batch([
    db
      .update(adminUsers)
      .set({ failedAttempts: 0, lockedUntil: null, updatedAt: now })
      .where(eq(adminUsers.id, user.id)),
    db.insert(adminSessions).values({
      id: crypto.randomUUID(),
      tokenHash: await sha256Hex(token),
      adminUserId: user.id,
      mfaPassed: false,
      ipHash: input.ipHash,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt: now + PENDING_MFA_TTL_MS,
    }),
    record(true),
  ]);
  return { ok: true, token, needsTotpSetup: user.totpSecretEnc === null };
}

export interface SessionInfo {
  admin: AdminContext;
  mfaPassed: boolean;
  hasTotp: boolean;
  pendingTotpEnc: string | null;
}

export async function readSession(db: Db, token: string | undefined): Promise<SessionInfo | null> {
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const now = Date.now();
  const [row] = await db
    .select({ session: adminSessions, user: adminUsers })
    .from(adminSessions)
    .innerJoin(adminUsers, eq(adminUsers.id, adminSessions.adminUserId))
    .where(eq(adminSessions.tokenHash, await sha256Hex(token)))
    .limit(1);
  if (!row) return null;
  const { session, user } = row;
  const idleExpired = session.mfaPassed && now - session.lastSeenAt > SESSION_IDLE_MS;
  if (session.expiresAt <= now || idleExpired || !user.isActive) {
    await db.delete(adminSessions).where(eq(adminSessions.id, session.id));
    return null;
  }
  // تحديث "آخر نشاط" مرة كل 5 دقايق بس، عشان نوفّر كتابات D1.
  if (session.mfaPassed && now - session.lastSeenAt > 5 * 60 * 1000) {
    await db.update(adminSessions).set({ lastSeenAt: now }).where(eq(adminSessions.id, session.id));
  }
  return {
    admin: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sessionId: session.id,
    },
    mfaPassed: session.mfaPassed,
    hasTotp: user.totpSecretEnc !== null,
    pendingTotpEnc: session.pendingTotpEnc,
  };
}

/** أول تفعيل: سر جديد بيتحفظ مؤقتاً في الجلسة لحد ما يتأكد. بيرجّع المفتاح عشان يتكتب في التطبيق. */
export async function beginTotpSetup(
  db: Db,
  config: AppConfig,
  session: SessionInfo,
): Promise<{ secretBase32: string; uri: string }> {
  let secret: OTPAuth.Secret;
  if (session.pendingTotpEnc) {
    secret = OTPAuth.Secret.fromBase32(
      await decryptField(session.pendingTotpEnc, config.ENCRYPTION_KEY),
    );
  } else {
    secret = new OTPAuth.Secret({ size: 20 });
    await db
      .update(adminSessions)
      .set({ pendingTotpEnc: await encryptField(secret.base32, config.ENCRYPTION_KEY) })
      .where(eq(adminSessions.id, session.admin.sessionId));
  }
  const totp = new OTPAuth.TOTP({ issuer: TOTP_ISSUER, label: session.admin.email, secret });
  return { secretBase32: secret.base32, uri: totp.toString() };
}

/**
 * التحقق من كود الـ TOTP (أو تأكيد التفعيل). عند النجاح: الجلسة بتتقفل على توكن جديد
 * (منع session fixation) والكود ما ينفعش يتستخدم تاني (afterCounter).
 */
export async function verifyTotp(
  db: Db,
  config: AppConfig,
  session: SessionInfo,
  code: string,
): Promise<{ ok: true; token: string; enrolled: boolean } | { ok: false }> {
  if (!/^\d{6}$/.test(code)) return { ok: false };
  const [user] = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, session.admin.id))
    .limit(1);
  if (!user) return { ok: false };

  const enrolling = user.totpSecretEnc === null;
  const secretEnc = enrolling ? session.pendingTotpEnc : user.totpSecretEnc;
  if (!secretEnc) return { ok: false };

  const totp = new OTPAuth.TOTP({
    issuer: TOTP_ISSUER,
    label: user.email,
    secret: OTPAuth.Secret.fromBase32(await decryptField(secretEnc, config.ENCRYPTION_KEY)),
  });
  const timestamp = Date.now();
  const delta = totp.validate({
    token: code,
    timestamp,
    window: 1,
    ...(user.totpLastCounter !== null ? { afterCounter: user.totpLastCounter } : {}),
  });
  if (delta === null) return { ok: false };
  const usedCounter = totp.counter({ timestamp }) + delta;

  // تحديث شرطي: لو كود تاني بنفس الـ counter اتقبل في نفس اللحظة، واحد بس ينجح.
  const updated = await db
    .update(adminUsers)
    .set({
      totpLastCounter: usedCounter,
      lastLoginAt: timestamp,
      updatedAt: timestamp,
      ...(enrolling ? { totpSecretEnc: secretEnc } : {}),
    })
    .where(
      and(
        eq(adminUsers.id, user.id),
        user.totpLastCounter === null
          ? sql`${adminUsers.totpLastCounter} IS NULL`
          : eq(adminUsers.totpLastCounter, user.totpLastCounter),
      ),
    )
    .returning({ id: adminUsers.id });
  if (updated.length === 0) return { ok: false };

  const token = randomToken();
  await db
    .update(adminSessions)
    .set({
      tokenHash: await sha256Hex(token),
      mfaPassed: true,
      pendingTotpEnc: null,
      lastSeenAt: timestamp,
      expiresAt: timestamp + SESSION_TTL_MS,
    })
    .where(eq(adminSessions.id, session.admin.sessionId));
  return { ok: true, token, enrolled: enrolling };
}

export async function logout(db: Db, sessionId: string): Promise<void> {
  await db.delete(adminSessions).where(eq(adminSessions.id, sessionId));
}
