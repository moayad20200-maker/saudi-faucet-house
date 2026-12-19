import { and, eq, gt, ne, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as OTPAuth from "otpauth";
import { adminSessions, adminUsers, loginAttempts } from "../../db/schema";
import type { AppConfig } from "../../env";
import {
  decryptField,
  dummyPasswordHash,
  encryptField,
  hmacHex,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "../../lib/crypto";
import type { AdminContext } from "../../types";

export const SESSION_COOKIE = "__Host-sfh_admin";
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // أقصى عمر للجلسة
export const SESSION_IDLE_MS = 2 * 60 * 60 * 1000; // خروج تلقائي بعد ساعتين من غير نشاط
const PENDING_MFA_TTL_MS = 10 * 60 * 1000; // وقت إدخال كود الـ TOTP بعد كلمة السر
const WINDOW_MS = 15 * 60 * 1000;
// الحماية من التخمين على 3 مستويات (المراجعة: ما ينفعش حد يقفل حساب المالك من برّه):
const PAIR_MAX_FAILURES = 5; // لكل (حساب + IP): يوقف المهاجم من غير ما يأثر على المالك من جهازه
const IP_MAX_FAILURES = 20; // لكل IP على كل الحسابات
const ACCOUNT_LOCK_FAILURES = 50; // قفل عام للحساب لو التخمين جاي من IPs كتير
const ACCOUNT_LOCK_MS = 15 * 60 * 1000;
export const TOTP_MAX_FAILURES = 5; // أكواد غلط في نفس الجلسة، وبعدها الجلسة بتتمسح
const TOTP_ISSUER = "Saudi Faucet House";

type Db = DrizzleD1Database;

export type LoginResult =
  | { ok: true; token: string; needsTotpSetup: boolean }
  | { ok: false; reason: "invalid" | "throttled" };

/** بصمة الإيميل (HMAC) اللي بتتخزن في login_attempts بدل الإيميل نفسه. */
async function emailKey(email: string, config: AppConfig): Promise<string> {
  return (await hmacHex(`login:${email}`, config.HMAC_KEY)).slice(0, 32);
}

/** هل الـ IP ده (أو الحساب ده من الـ IP ده) عدّى الحد؟ استعلام واحد. */
async function isThrottled(db: Db, ipHash: string, key: string, now: number): Promise<boolean> {
  const [row] = await db
    .select({
      ip: sql<number>`coalesce(sum(${loginAttempts.ipHash} = ${ipHash}), 0)`,
      pair: sql<number>`coalesce(sum(${loginAttempts.ipHash} = ${ipHash} AND ${loginAttempts.email} = ${key}), 0)`,
    })
    .from(loginAttempts)
    .where(
      and(
        eq(loginAttempts.success, false),
        gt(loginAttempts.at, now - WINDOW_MS),
        or(eq(loginAttempts.ipHash, ipHash), eq(loginAttempts.email, key)),
      ),
    );
  return (row?.ip ?? 0) >= IP_MAX_FAILURES || (row?.pair ?? 0) >= PAIR_MAX_FAILURES;
}

/** محاولة فاشلة على حساب موجود: القفل العام بيرجع يتحسب من الأول بعد ما مدته تخلص. */
function bumpAccountFailures(db: Db, userId: string, now: number) {
  const expired = sql`(${adminUsers.lockedUntil} IS NOT NULL AND ${adminUsers.lockedUntil} <= ${now})`;
  const next = sql`(CASE WHEN ${expired} THEN 1 ELSE ${adminUsers.failedAttempts} + 1 END)`;
  return db
    .update(adminUsers)
    .set({
      failedAttempts: next,
      lockedUntil: sql`CASE WHEN ${next} >= ${ACCOUNT_LOCK_FAILURES} THEN ${now + ACCOUNT_LOCK_MS} WHEN ${expired} THEN NULL ELSE ${adminUsers.lockedUntil} END`,
      updatedAt: now,
    })
    .where(eq(adminUsers.id, userId));
}

export async function login(
  db: Db,
  config: AppConfig,
  input: { email: string; password: string; ipHash: string; userAgent: string | null },
): Promise<LoginResult> {
  const now = Date.now();
  const email = input.email.trim().toLowerCase();
  const key = await emailKey(email, config);

  // لما الحد يتعدّى: ولا قراءة للحساب ولا كتابة (عشان الإغراق ما يستهلكش حصة D1).
  // نفس الرد للإيميل الموجود وغير الموجود.
  if (await isThrottled(db, input.ipHash, key, now)) return { ok: false, reason: "throttled" };

  const [user] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
  const record = (success: boolean) =>
    db.insert(loginAttempts).values({ ipHash: input.ipHash, email: key, success, at: now });

  if (!user?.isActive || (user.lockedUntil !== null && user.lockedUntil > now)) {
    // نفس التكلفة تقريباً في كل الحالات، عشان التوقيت ما يكشفش الحسابات.
    await verifyPassword(
      input.password,
      config.PASSWORD_PEPPER,
      dummyPasswordHash(config.PBKDF2_ITERATIONS),
    );
    await record(false);
    return { ok: false, reason: user?.isActive ? "throttled" : "invalid" };
  }

  const valid = await verifyPassword(input.password, config.PASSWORD_PEPPER, user.passwordHash);
  if (!valid) {
    await db.batch([bumpAccountFailures(db, user.id, now), record(false)]);
    return { ok: false, reason: "invalid" };
  }

  // كلمة السر الصح لوحدها ما بتصفّرش العدّاد؛ ده بيحصل بعد الـ TOTP.
  const token = randomToken();
  await db.batch([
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

export type TotpResult =
  { ok: true; token: string; enrolled: boolean } | { ok: false; ended: boolean };

/**
 * التحقق من كود الـ TOTP (أو تأكيد التفعيل). عند النجاح: الجلسة بتتقفل على توكن جديد
 * (منع session fixation) والكود ما ينفعش يتستخدم تاني (afterCounter).
 * عند الفشل: بيتحسب على الجلسة والـ IP والحساب، وبعد TOTP_MAX_FAILURES الجلسة بتتمسح.
 */
export async function verifyTotp(
  db: Db,
  config: AppConfig,
  session: SessionInfo,
  code: string,
  ipHash: string,
): Promise<TotpResult> {
  const now = Date.now();
  const key = await emailKey(session.admin.email, config);
  if (await isThrottled(db, ipHash, key, now)) {
    await logout(db, session.admin.sessionId);
    return { ok: false, ended: true };
  }

  const [user] = await db
    .select()
    .from(adminUsers)
    .where(eq(adminUsers.id, session.admin.id))
    .limit(1);
  if (!user) return { ok: false, ended: false };

  const enrolling = user.totpSecretEnc === null;
  const secretEnc = enrolling ? session.pendingTotpEnc : user.totpSecretEnc;

  let usedCounter: number | null = null;
  if (secretEnc && /^\d{6}$/.test(code)) {
    const totp = new OTPAuth.TOTP({
      issuer: TOTP_ISSUER,
      label: user.email,
      secret: OTPAuth.Secret.fromBase32(await decryptField(secretEnc, config.ENCRYPTION_KEY)),
    });
    const delta = totp.validate({
      token: code,
      timestamp: now,
      window: 1,
      ...(user.totpLastCounter !== null ? { afterCounter: user.totpLastCounter } : {}),
    });
    if (delta !== null) usedCounter = totp.counter({ timestamp: now }) + delta;
  }

  if (usedCounter === null) {
    const [, , counted] = await db.batch([
      bumpAccountFailures(db, user.id, now),
      db.insert(loginAttempts).values({ ipHash, email: key, success: false, at: now }),
      db
        .update(adminSessions)
        .set({ totpFailures: sql`${adminSessions.totpFailures} + 1` })
        .where(eq(adminSessions.id, session.admin.sessionId))
        .returning({ failures: adminSessions.totpFailures }),
    ]);
    if ((counted[0]?.failures ?? TOTP_MAX_FAILURES) >= TOTP_MAX_FAILURES) {
      await logout(db, session.admin.sessionId);
      return { ok: false, ended: true };
    }
    return { ok: false, ended: false };
  }

  // تحديث شرطي: لو كود تاني بنفس الـ counter اتقبل في نفس اللحظة، واحد بس ينجح.
  const updated = await db
    .update(adminUsers)
    .set({
      totpLastCounter: usedCounter,
      failedAttempts: 0,
      lockedUntil: null,
      lastLoginAt: now,
      updatedAt: now,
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
  if (updated.length === 0) return { ok: false, ended: false };

  const token = randomToken();
  await db.batch([
    db
      .update(adminSessions)
      .set({
        tokenHash: await sha256Hex(token),
        mfaPassed: true,
        pendingTotpEnc: null,
        totpFailures: 0,
        lastSeenAt: now,
        expiresAt: now + SESSION_TTL_MS,
      })
      .where(eq(adminSessions.id, session.admin.sessionId)),
    // أول تفعيل: أي جلسة تانية اتفتحت قبل الـ 2FA بتتقفل.
    db
      .delete(adminSessions)
      .where(
        and(
          eq(adminSessions.adminUserId, user.id),
          ne(adminSessions.id, session.admin.sessionId),
          enrolling ? sql`1 = 1` : sql`${adminSessions.mfaPassed} = 0`,
        ),
      ),
  ]);
  return { ok: true, token, enrolled: enrolling };
}

export async function logout(db: Db, sessionId: string): Promise<void> {
  await db.delete(adminSessions).where(eq(adminSessions.id, sessionId));
}
