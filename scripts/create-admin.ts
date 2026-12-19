/**
 * إنشاء حساب إدارة (أول مالك مثلاً). كلمة السر بتتعمل hash هنا بنفس طريقة الـ Worker،
 * والـ SQL بيتنفّذ بـ wrangler. كلمة السر ما بتتكتبش في أي ملف ولا في سجل الأوامر.
 *
 * محلياً: حط ADMIN_EMAIL و ADMIN_NAME و ADMIN_PASSWORD في .dev.vars (مش في سطر الأمر
 * عشان ما تتسجلش في shell history)، وبعدها: npm run admin:create، وامسح ADMIN_PASSWORD من الملف.
 * على staging (بعد ما PASSWORD_PEPPER يتحط كـ Wrangler Secret بنفس القيمة في متغير البيئة):
 *   ... npm run admin:create -- --env staging --remote
 * التحقق بخطوتين بيتفعّل إجبارياً أول مرة الحساب يدخل.
 */
import { spawnSync } from "node:child_process";
import { hashPassword } from "../src/lib/crypto.ts";
import { ADMIN_ROLES, type AdminRole } from "../src/db/schema.ts";

// process.env هنا Node عادي (مش bindings الـ Worker).
const env = process.env as Record<string, string | undefined>;
const email = env.ADMIN_EMAIL?.trim().toLowerCase() ?? "";
const name = env.ADMIN_NAME?.trim() ?? "";
const password = env.ADMIN_PASSWORD ?? "";
const role = (env.ADMIN_ROLE ?? "owner") as AdminRole;
const pepper = env.PASSWORD_PEPPER ?? "";
const iterations = Number(env.PBKDF2_ITERATIONS ?? "100000");

function fail(message: string): never {
  console.error(`❌ ${message}`);
  process.exit(1);
}

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("ADMIN_EMAIL غير صالح");
if (name.length < 2) fail("ADMIN_NAME مطلوب");
if (password.length < 12) fail("ADMIN_PASSWORD لازم 12 حرف على الأقل");
if (!ADMIN_ROLES.includes(role)) fail(`ADMIN_ROLE لازم يكون واحد من: ${ADMIN_ROLES.join(", ")}`);
if (pepper.length < 32) fail("PASSWORD_PEPPER مش موجود (محلياً بيتقرا من .dev.vars)");

const hash = await hashPassword(password, pepper, iterations);
const now = Date.now();
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
const sql = `INSERT INTO admin_users (id, email, name, role, password_hash, created_at, updated_at) VALUES (${q(crypto.randomUUID())}, ${q(email)}, ${q(name)}, ${q(role)}, ${q(hash)}, ${String(now)}, ${String(now)});`;

const extra = process.argv.slice(2);
const target = extra.includes("--remote") ? extra : ["--local", ...extra];
const result = spawnSync("npx", ["wrangler", "d1", "execute", "DB", ...target, "--command", sql], {
  stdio: ["ignore", "inherit", "inherit"],
  env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
});
if (result.status !== 0) fail("wrangler فشل (يمكن الإيميل مستخدم قبل كده)");
console.log(`✅ اتعمل حساب ${role}: ${email}`);
