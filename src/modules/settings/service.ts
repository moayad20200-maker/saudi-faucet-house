import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { z } from "zod";
import { storeSettings } from "../../db/commerce";

/**
 * إعدادات المتجر اللي المالك بيظبطها من اللوحة (صف واحد JSON).
 * القيم الافتراضية "فاضية" عن قصد: مفيش رقم ضريبي أو اسم منشأة وهمي، والفاتورة الضريبية
 * ما بتطلعش غير لما البيانات القانونية تتكتب (سؤال 1 و3 للشريك).
 */
const money = z.number().int().min(0).max(100_000_000);

export const settingsSchema = z.object({
  sellerNameAr: z.string().max(120).default(""),
  sellerNameEn: z.string().max(120).default(""),
  vatNumber: z
    .string()
    .regex(/^(3\d{13}3)?$/, "الرقم الضريبي 15 رقم يبدأ وينتهي بـ 3")
    .default(""),
  crNumber: z.string().max(20).default(""),
  sellerAddress: z.string().max(300).default(""),
  codEnabled: z.boolean().default(true),
  codFeeHalalas: money.default(0),
  codMaxHalalas: money.nullable().default(null),
  freeShippingThresholdHalalas: money.nullable().default(null),
  processingDays: z.number().int().min(0).max(30).default(1),
  maxOrdersPerPhonePerDay: z.number().int().min(1).max(50).default(3),
  termsVersion: z.string().min(1).max(20).default("1"),
  termsAr: z.string().max(20_000).default(""),
  termsEn: z.string().max(20_000).default(""),
  returnsAr: z.string().max(20_000).default(""),
  returnsEn: z.string().max(20_000).default(""),
  whatsappConfirmTemplate: z
    .string()
    .max(1000)
    .default(
      "مرحباً {name}، نشكرك على طلبك من بيت الخلاطات رقم {number} بقيمة {total} ر.س (دفع عند الاستلام). هل نؤكد الطلب للشحن؟",
    ),
});

export type StoreSettings = z.infer<typeof settingsSchema>;

const KEY = "store";

export async function getSettings(db: DrizzleD1Database): Promise<StoreSettings> {
  const [row] = await db.select().from(storeSettings).where(eq(storeSettings.key, KEY)).limit(1);
  let stored: unknown;
  try {
    stored = row ? JSON.parse(row.value) : {};
  } catch {
    stored = {};
  }
  // كل حقل لوحده: الحقل التالف بس بيرجع للافتراضي (مش كل الإعدادات)، والباقي بيفضل زي ما هو.
  const parsed = settingsSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  const source = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  const safe: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(settingsSchema.shape)) {
    if (field.safeParse(source[key]).success) safe[key] = source[key];
    else console.warn(`store settings: invalid field ${key}, using default`);
  }
  return settingsSchema.parse(safe);
}

export async function saveSettings(
  db: DrizzleD1Database,
  settings: StoreSettings,
  actorId: string,
): Promise<void> {
  const value = JSON.stringify(settingsSchema.parse(settings));
  const now = Date.now();
  await db
    .insert(storeSettings)
    .values({ key: KEY, value, updatedAt: now, updatedBy: actorId })
    .onConflictDoUpdate({
      target: storeSettings.key,
      set: { value, updatedAt: now, updatedBy: actorId },
    });
}

/** الفاتورة الضريبية محتاجة اسم المنشأة والرقم الضريبي على الأقل. */
export function invoicingReady(s: StoreSettings): boolean {
  return s.sellerNameAr.trim() !== "" && s.vatNumber !== "";
}
