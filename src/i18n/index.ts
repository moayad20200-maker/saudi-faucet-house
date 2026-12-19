import type { Locale } from "../lib/dates";

/** نصوص الواجهة. العربي هو الأساس، والإنجليزي لازم يغطي نفس المفاتيح (TypeScript بيتأكد). */
const ar = {
  storeName: "بيت الخلاطات السعودي",
  storeNameShort: "بيت الخلاطات",
  tagline: "خلاطات ومستلزمات حمامات ومطابخ أصلية، بتوصيل لكل مناطق المملكة.",
  comingSoonTitle: "المتجر قيد الإنشاء",
  comingSoonBody: "نجهّز المتجر حالياً، وقريباً يمكنك تسوّق خلاطات المطابخ والمغاسل والدش والشطافات.",
  switchLanguage: "English",
  maintenanceTitle: "المتجر تحت الصيانة",
  maintenanceBody: "نحدّث المتجر حالياً وسنعود خلال وقت قصير. شكراً لصبرك.",
  notFoundTitle: "الصفحة غير موجودة",
  notFoundBody: "هذا الرابط غير موجود أو تم نقله.",
  backHome: "الرجوع للرئيسية",
  errorTitle: "حصل خطأ غير متوقع",
  errorBody: "سجّلنا المشكلة وسنعمل على إصلاحها. حاول مرة أخرى بعد قليل.",
  // الإدارة
  adminTitle: "لوحة التحكم",
  login: "تسجيل الدخول",
  email: "البريد الإلكتروني",
  password: "كلمة المرور",
  loginFailed: "البيانات غير صحيحة.",
  tooManyAttempts: "تم إيقاف المحاولة مؤقتاً بسبب محاولات كثيرة. حاول بعد 15 دقيقة.",
  totpTitle: "التحقق بخطوتين",
  totpPrompt: "اكتب الكود المكوّن من 6 أرقام من تطبيق المصادقة.",
  totpCode: "رمز التحقق",
  totpInvalid: "الرمز غير صحيح أو مستخدم قبل كده.",
  totpSetupTitle: "تفعيل التحقق بخطوتين",
  totpSetupBody:
    "التحقق بخطوتين إجباري لكل حسابات الإدارة. افتح تطبيق مصادقة (Google Authenticator أو Microsoft Authenticator)، اختار إضافة حساب بمفتاح، واكتب المفتاح ده:",
  totpSetupConfirm: "تأكيد وتفعيل",
  verify: "تحقق",
  logout: "تسجيل الخروج",
  dashboard: "الرئيسية",
  styleguide: "دليل التصميم",
  activity: "سجل النشاط",
  forbidden: "ليس لديك صلاحية لهذه الصفحة.",
  welcome: "أهلاً",
  role: "الدور",
  today: "اليوم",
  roles: {
    owner: "المالك",
    manager: "مدير المتجر",
    support: "خدمة العملاء",
    supplier: "المورّد",
    accountant: "المحاسب",
  },
  activityAt: "الوقت",
  activityActor: "المستخدم",
  activityAction: "الإجراء",
  activityEntity: "العنصر",
  noActivity: "مفيش نشاط مسجّل لسه.",
  actions: {
    "auth.login": "تسجيل دخول",
    "auth.logout": "تسجيل خروج",
    "auth.login_failed": "محاولة دخول فاشلة",
    "auth.totp_failed": "رمز تحقق غير صحيح",
    "auth.totp_enrolled": "تفعيل التحقق بخطوتين",
    "catalog.product_saved": "حفظ منتج",
    "catalog.product_deleted": "حذف منتج",
    "catalog.variant_saved": "حفظ نوع منتج",
    "catalog.variant_deleted": "حذف نوع منتج",
    "catalog.brand_saved": "حفظ براند",
    "catalog.category_saved": "حفظ قسم",
    "orders.status_changed": "تغيير حالة طلب",
    "orders.tracking_updated": "تحديث تتبع شحنة",
    "orders.cod_blocked": "حظر الدفع عند الاستلام",
    "orders.cod_unblocked": "إلغاء حظر الدفع عند الاستلام",
    "invoices.issued": "إصدار فاتورة",
    "settings.saved": "حفظ الإعدادات",
    "shipping.rate_saved": "حفظ سعر شحن",
    "shipping.holidays_saved": "تعديل الإجازات",
    "coupons.saved": "حفظ كوبون",
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Messages = Widen<typeof ar>;

const en: Messages = {
  storeName: "Saudi Faucet House",
  storeNameShort: "Faucet House",
  tagline: "Genuine kitchen and bathroom faucets, delivered across Saudi Arabia.",
  comingSoonTitle: "Store under construction",
  comingSoonBody:
    "We are preparing the store. Soon you will be able to shop kitchen, basin, shower and bidet faucets.",
  switchLanguage: "العربية",
  maintenanceTitle: "Store under maintenance",
  maintenanceBody:
    "We are updating the store and will be back shortly. Thank you for your patience.",
  notFoundTitle: "Page not found",
  notFoundBody: "This link does not exist or has moved.",
  backHome: "Back to home",
  errorTitle: "Something went wrong",
  errorBody: "We logged the problem and will fix it. Please try again shortly.",
  adminTitle: "Admin",
  login: "Sign in",
  email: "Email",
  password: "Password",
  loginFailed: "Incorrect credentials.",
  tooManyAttempts: "Paused after too many attempts. Try again in 15 minutes.",
  totpTitle: "Two-step verification",
  totpPrompt: "Enter the 6-digit code from your authenticator app.",
  totpCode: "Verification code",
  totpInvalid: "The code is wrong or was already used.",
  totpSetupTitle: "Turn on two-step verification",
  totpSetupBody:
    "Two-step verification is required for every admin account. Open an authenticator app (Google Authenticator or Microsoft Authenticator), add an account with a setup key, and enter this key:",
  totpSetupConfirm: "Confirm and turn on",
  verify: "Verify",
  logout: "Sign out",
  dashboard: "Dashboard",
  styleguide: "Style guide",
  activity: "Activity log",
  forbidden: "You do not have permission for this page.",
  welcome: "Welcome",
  role: "Role",
  today: "Today",
  roles: {
    owner: "Owner",
    manager: "Store manager",
    support: "Customer support",
    supplier: "Supplier",
    accountant: "Accountant",
  },
  activityAt: "Time",
  activityActor: "User",
  activityAction: "Action",
  activityEntity: "Item",
  noActivity: "No activity yet.",
  actions: {
    "auth.login": "Signed in",
    "auth.logout": "Signed out",
    "auth.login_failed": "Failed sign-in",
    "auth.totp_failed": "Wrong verification code",
    "auth.totp_enrolled": "Turned on two-step verification",
    "catalog.product_saved": "Product saved",
    "catalog.product_deleted": "Product deleted",
    "catalog.variant_saved": "Variant saved",
    "catalog.variant_deleted": "Variant deleted",
    "catalog.brand_saved": "Brand saved",
    "catalog.category_saved": "Category saved",
    "orders.status_changed": "Order status changed",
    "orders.tracking_updated": "Tracking updated",
    "orders.cod_blocked": "Cash on delivery blocked",
    "orders.cod_unblocked": "Cash on delivery unblocked",
    "invoices.issued": "Invoice issued",
    "settings.saved": "Settings saved",
    "shipping.rate_saved": "Shipping rate saved",
    "shipping.holidays_saved": "Holidays changed",
    "coupons.saved": "Coupon saved",
  },
};

const catalogs: Record<Locale, Messages> = { ar, en };

export function t(locale: Locale): Messages {
  return catalogs[locale];
}

export function dir(locale: Locale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}

/** اللغة من أول جزء في المسار: /en/... إنجليزي، وأي حاجة تانية عربي. */
export function localeFromPath(pathname: string): Locale {
  return pathname === "/en" || pathname.startsWith("/en/") ? "en" : "ar";
}
