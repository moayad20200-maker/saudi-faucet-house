import { z } from "zod";

/**
 * قراءة متغيرات البيئة والأسرار والتحقق منها مرة واحدة لكل طلب.
 * الأسرار (PASSWORD_PEPPER, ENCRYPTION_KEY, HMAC_KEY) بتيجي من Wrangler Secrets،
 * ومحلياً من ملف .dev.vars (متجاهل في git). الأسماء في README.
 */
const hex64 = z.string().regex(/^[0-9a-f]{64}$/, "لازم 64 حرف hex");

const configSchema = z.object({
  ENVIRONMENT: z.enum(["development", "staging", "production"]),
  // فاضي لحد ما يبقى فيه دومين؛ من غير "/" في الآخر.
  SITE_URL: z
    .union([z.url({ protocol: /^https?$/ }), z.literal("")])
    .transform((v) => v.replace(/\/+$/, "")),
  ALLOW_INDEXING: z.enum(["true", "false"]).transform((v) => v === "true"),
  MAINTENANCE_MODE: z.enum(["true", "false"]).transform((v) => v === "true"),
  PBKDF2_ITERATIONS: z.coerce
    .number()
    .int()
    .min(10_000)
    .max(100_000) /* سقف آمن لـ Web Crypto في Workers */,
  PASSWORD_PEPPER: z.string().min(32),
  ENCRYPTION_KEY: hex64,
  HMAC_KEY: hex64,
});

export type AppConfig = z.infer<typeof configSchema>;

export interface Bindings extends CloudflareBindings {
  PASSWORD_PEPPER: string;
  ENCRYPTION_KEY: string;
  HMAC_KEY: string;
  // اختيارية (المرحلة 2): من غيرها الميزة بتتقفل بهدوء. القيم السرية Wrangler Secrets بس.
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

export function readConfig(env: Bindings): AppConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    // ما بنطبعش القيم، أسماء المتغيرات الناقصة بس.
    const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`إعدادات البيئة ناقصة أو غلط: ${names}`);
  }
  const config = parsed.data;
  // الـ staging دايماً noindex مهما كانت القيمة (القرار 18).
  if (config.ENVIRONMENT !== "production") config.ALLOW_INDEXING = false;
  return config;
}
