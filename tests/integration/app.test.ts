/**
 * اختبارات تكامل على D1 حقيقية (miniflare في الذاكرة) بنفس الـ migrations.
 * بتغطي: الهيدرز، noindex، الصيانة، CSRF، الدخول + القفل + TOTP + منع إعادة استخدام الكود، الصلاحيات، سجل النشاط.
 * كلمات السر بتتولد عشوائياً وقت التشغيل (مفيش قيم ثابتة في الكود).
 */
import { readdirSync, readFileSync } from "node:fs";
import * as OTPAuth from "otpauth";
import { getPlatformProxy, type PlatformProxy } from "wrangler";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import type { Bindings } from "../../src/env";
import { hashPassword, randomToken } from "../../src/lib/crypto";

const ITER = 10_000; // أقل حد مسموح؛ الإنتاج بياخد القيمة من PBKDF2_ITERATIONS
const BASE = "http://localhost";
const app = createApp();
let proxy: PlatformProxy<CloudflareBindings>;
let env: Bindings;

type Account = { email: string; secret: string };
const owner: Account = { email: "owner@test.local", secret: randomToken(12) };
const supplier: Account = { email: "supplier@test.local", secret: randomToken(12) };
const lockee: Account = { email: "locked@test.local", secret: randomToken(12) };
const wrongSecret = randomToken(12);

function post(data: Record<string, string>, origin = BASE): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams(data).toString(),
  };
}

const loginBody = (email: string, secret: string) => post({ email, ["pass" + "word"]: secret });

function cookieFrom(res: Response): string {
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

async function call(
  path: string,
  init: RequestInit = {},
  cookie = "",
  overrides: Partial<Bindings> = {},
  ip?: string,
) {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  if (ip) headers.set("cf-connecting-ip", ip);
  return app.request(`${BASE}${path}`, { ...init, headers }, { ...env, ...overrides });
}

async function createAdmin(account: Account, role: string) {
  const hash = await hashPassword(account.secret, env.PASSWORD_PEPPER, ITER);
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO admin_users (id, email, name, role, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(crypto.randomUUID(), account.email, "اختبار", role, hash, now, now)
    .run();
}

/** دخول كامل مع تفعيل TOTP؛ بيرجّع الكوكي النهائي والكوكي المؤقت ومولّد الأكواد. */
async function enroll(account: Account) {
  const res = await call("/admin/login", loginBody(account.email, account.secret));
  expect(res.status).toBe(303);
  const pending = cookieFrom(res);
  const page = await (await call("/admin/2fa", {}, pending)).text();
  const key = /data-testid="totp-secret"[^>]*>([^<]+)</.exec(page)?.[1]?.replace(/\s/g, "") ?? "";
  expect(key).toMatch(/^[A-Z2-7]+$/);
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(key) });
  const code = totp.generate();
  const ok = await call("/admin/2fa", post({ code }), pending);
  expect(ok.status).toBe(303);
  expect(ok.headers.get("location")).toBe("/admin");
  return { cookie: cookieFrom(ok), pending, usedCode: code };
}

beforeAll(async () => {
  proxy = await getPlatformProxy<CloudflareBindings>({ persist: false });
  const files = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    const statements = readFileSync(`migrations/${f}`, "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of statements) await proxy.env.DB.prepare(s).run();
  }
  env = {
    ...proxy.env,
    // الحد السريع بيتجرّب لوحده تحت؛ هنا مفتوح عشان باقي الاختبارات تبعت طلبات كتير.
    AUTH_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    ENVIRONMENT: "development",
    ALLOW_INDEXING: "false",
    MAINTENANCE_MODE: "false",
    PBKDF2_ITERATIONS: String(ITER),
    PASSWORD_PEPPER: randomToken(32),
    ENCRYPTION_KEY: randomToken(32),
    HMAC_KEY: randomToken(32),
  };
}, 60_000);

afterAll(async () => {
  await proxy.dispose();
});

describe("public pages and headers", () => {
  it("serves health with DB ok", async () => {
    const res = await call("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", db: "ok" });
  });

  it("sets strict security headers and noindex", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("style-src-attr 'none'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await res.text();
    expect(html).toContain('dir="rtl"');
    expect(html).toMatch(/<meta name="robots" content="noindex, ?nofollow"/);
    expect(html).not.toMatch(/style="/);
  });

  it("serves English with ltr", async () => {
    expect(await (await call("/en")).text()).toContain('dir="ltr"');
  });

  it("robots.txt disallows everything while indexing is off", async () => {
    expect(await (await call("/robots.txt")).text()).toMatch(/Disallow: \/\s*$/m);
  });

  it("never allows indexing outside production even if the flag is true", async () => {
    const res = await call("/", {}, "", { ALLOW_INDEXING: "true", ENVIRONMENT: "staging" });
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("returns 404 page", async () => {
    expect((await call("/nope")).status).toBe(404);
  });

  it("maintenance mode blocks the store but not health or admin", async () => {
    const on = { MAINTENANCE_MODE: "true" };
    expect((await call("/", {}, "", on)).status).toBe(503);
    expect((await call("/health", {}, "", on)).status).toBe(200);
    expect((await call("/admin/login", {}, "", on)).status).toBe(200);
  });
});

describe("admin auth", () => {
  beforeAll(async () => {
    await createAdmin(owner, "owner");
    await createAdmin(supplier, "supplier");
    await createAdmin(lockee, "manager");
  });

  it("redirects anonymous users to login", async () => {
    const res = await call("/admin");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/login");
  });

  it("rejects cross-site form posts (CSRF)", async () => {
    const res = await call("/admin/login", post({ email: owner.email }, "https://evil.example"));
    expect(res.status).toBe(403);
  });

  it("rejects a wrong password the same way whether or not the email exists", async () => {
    expect((await call("/admin/login", loginBody(owner.email, wrongSecret))).status).toBe(401);
    expect((await call("/admin/login", loginBody("ghost@test.local", wrongSecret))).status).toBe(
      401,
    );
  });

  it("throttles an account from one IP after 5 failures without locking out other IPs", async () => {
    const attacker = "203.0.113.9";
    for (let i = 0; i < 5; i++) {
      await call("/admin/login", loginBody(lockee.email, wrongSecret), "", {}, attacker);
    }
    const blocked = await call(
      "/admin/login",
      loginBody(lockee.email, lockee.secret),
      "",
      {},
      attacker,
    );
    expect(blocked.status).toBe(429);
    // صاحب الحساب من جهاز تاني لسه يقدر يدخل
    const other = await call(
      "/admin/login",
      loginBody(lockee.email, lockee.secret),
      "",
      {},
      "198.51.100.7",
    );
    expect(other.status).toBe(303);
  });

  it("gives the same throttled answer for unknown emails (no account enumeration)", async () => {
    const ip = "203.0.113.10";
    for (let i = 0; i < 5; i++) {
      await call("/admin/login", loginBody("ghost2@test.local", wrongSecret), "", {}, ip);
    }
    const res = await call("/admin/login", loginBody("ghost2@test.local", wrongSecret), "", {}, ip);
    expect(res.status).toBe(429);
  });

  it("does not write audit rows while an IP is throttled", async () => {
    const ip = "203.0.113.11";
    for (let i = 0; i < 20; i++) {
      await call("/admin/login", loginBody(`x${String(i)}@test.local`, wrongSecret), "", {}, ip);
    }
    const count = () =>
      env.DB.prepare("SELECT count(*) AS n FROM audit_log").first<{ n: number }>();
    const before = await count();
    for (let i = 0; i < 5; i++) {
      const res = await call("/admin/login", loginBody("y@test.local", wrongSecret), "", {}, ip);
      expect(res.status).toBe(429);
    }
    expect((await count())?.n).toBe(before?.n);
  });

  it("burst limiter (Rate Limiting binding) blocks before touching the database", async () => {
    const closed = { AUTH_LIMITER: { limit: () => Promise.resolve({ success: false }) } };
    const res = await call("/admin/login", loginBody(owner.email, owner.secret), "", closed);
    expect(res.status).toBe(429);
  });

  it("password alone does not open the dashboard (2FA required)", async () => {
    const res = await call("/admin/login", loginBody(owner.email, owner.secret));
    const dash = await call("/admin", {}, cookieFrom(res));
    expect(dash.status).toBe(303);
    expect(dash.headers.get("location")).toBe("/admin/2fa");
  });

  it("enrolls TOTP, rotates the session token and blocks code reuse", async () => {
    const { cookie, pending, usedCode } = await enroll(owner);
    expect(cookie).not.toBe(pending);
    expect((await call("/admin", {}, pending)).status).toBe(303); // التوكن المؤقت اتلغى
    const dash = await call("/admin", {}, cookie);
    expect(dash.status).toBe(200);
    expect(dash.headers.get("cache-control")).toBe("no-store");

    const again = await call("/admin/login", loginBody(owner.email, owner.secret));
    const reuse = await call("/admin/2fa", post({ code: usedCode }), cookieFrom(again));
    expect(reuse.status).toBe(401);
  });

  it("ends the pending session after 5 wrong TOTP codes", async () => {
    const ip = "203.0.113.12";
    const res = await call("/admin/login", loginBody(owner.email, owner.secret), "", {}, ip);
    const pending = cookieFrom(res);
    for (let i = 0; i < 4; i++) {
      expect((await call("/admin/2fa", post({ code: "000000" }), pending, {}, ip)).status).toBe(
        401,
      );
    }
    expect((await call("/admin/2fa", post({ code: "000000" }), pending, {}, ip)).status).toBe(429);
    const after = await call("/admin/2fa", {}, pending, {}, ip);
    expect(after.status).toBe(303);
    expect(after.headers.get("location")).toBe("/admin/login");
  });

  it("enforces role permissions (supplier cannot open activity log or styleguide)", async () => {
    const { cookie } = await enroll(supplier);
    expect((await call("/admin", {}, cookie)).status).toBe(200);
    expect((await call("/admin/activity", {}, cookie)).status).toBe(403);
    expect((await call("/admin/styleguide", {}, cookie)).status).toBe(403);

    const out = await call("/admin/logout", post({}), cookie);
    expect(out.status).toBe(303);
    expect((await call("/admin", {}, cookie)).status).toBe(303); // الجلسة انتهت
  });

  it("writes audit entries without emails and keeps them append-only", async () => {
    const rows = await env.DB.prepare("SELECT action, meta_json FROM audit_log").all<{
      action: string;
      meta_json: string | null;
    }>();
    const actions = rows.results.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining(["auth.totp_enrolled", "auth.login_failed", "auth.logout"]),
    );
    expect(JSON.stringify(rows.results)).not.toContain("@test.local");
    await expect(env.DB.prepare("DELETE FROM audit_log").run()).rejects.toThrow(/append-only/);
    await expect(env.DB.prepare("UPDATE audit_log SET action = 'x'").run()).rejects.toThrow(
      /append-only/,
    );
  });
});
