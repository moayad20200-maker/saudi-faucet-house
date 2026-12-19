import type { Finish, ProductStatus } from "../../db/catalog";
import type { Locale } from "../../lib/dates";
import type { Sort } from "./service";

/** نصوص الكتالوج (المتجر عربي/إنجليزي، واللوحة عربي). */
const ar = {
  finishes: {
    chrome: "كروم",
    matte_black: "أسود مطفي",
    gold: "ذهبي",
    brushed_gold: "ذهبي مطفي",
    brushed_nickel: "نيكل مصقول",
    gunmetal: "جن ميتال",
    white: "أبيض",
  } satisfies Record<Finish, string>,
  statuses: {
    draft: "مسودة",
    published: "منشور",
    hidden: "مخفي",
    discontinued: "متوقف",
  } satisfies Record<ProductStatus, string>,
  sorts: {
    newest: "الأحدث",
    price_asc: "السعر: من الأقل",
    price_desc: "السعر: من الأعلى",
    best_selling: "الأكثر مبيعاً",
    discount: "أعلى خصم",
  } satisfies Record<Sort, string>,
  relations: {
    spare_part: "قطع غيار",
    accessory: "إكسسوارات",
    alternative: "بدائل",
    similar: "منتجات مشابهة",
  } as Record<string, string>,
  currency: "ر.س",
  vatIncluded: "شامل الضريبة",
  inStock: "متوفر",
  outOfStock: "غير متوفر حالياً",
  lowStock: (n: number) => `باقي ${String(n)} بس`,
  search: "بحث",
  searchPlaceholder: "ابحث باسم المنتج أو كود الموديل",
  searchResultsFor: (q: string) => `نتائج البحث عن «${q}»`,
  noResults: "مفيش منتجات مطابقة. جرّب كلمة تانية أو شيل بعض الفلاتر.",
  results: (n: number) => `${String(n)} منتج`,
  filters: "الفلاتر",
  applyFilters: "تطبيق",
  clearFilters: "مسح الفلاتر",
  brand: "البراند",
  finish: "التشطيب",
  price: "السعر",
  priceFrom: "من",
  priceTo: "إلى",
  availability: "التوفر",
  onlyInStock: "المتوفر بس",
  sortBy: "الترتيب",
  categories: "الأقسام",
  allProducts: "كل المنتجات",
  newest: "وصل حديثاً",
  home: "الرئيسية",
  model: "الموديل",
  sku: "SKU",
  specs: "المواصفات",
  description: "الوصف",
  inTheBox: "محتويات العلبة",
  warranty: "الضمان",
  warrantyMonths: (n: number) =>
    n % 12 === 0 ? arCount(n / 12, "سنة", "سنتان", "سنوات") : arCount(n, "شهر", "شهران", "أشهر"),
  origin: "بلد المنشأ",
  chooseFinish: "اختر التشطيب",
  addToCartSoon: "الطلب أونلاين قريباً",
  prev: "السابق",
  next: "التالي",
  pageOf: (p: number, n: number) => `صفحة ${String(p)} من ${String(n)}`,
  save: (bp: number) => `وفّر ${String(Math.floor(bp / 100))}%`,
  emptyStore: "المنتجات هتظهر هنا أول ما تتضاف من لوحة التحكم.",
  yes: "نعم",
  no: "لا",
};

type Messages = typeof ar;

const en: Messages = {
  finishes: {
    chrome: "Chrome",
    matte_black: "Matte black",
    gold: "Gold",
    brushed_gold: "Brushed gold",
    brushed_nickel: "Brushed nickel",
    gunmetal: "Gunmetal",
    white: "White",
  },
  statuses: {
    draft: "Draft",
    published: "Published",
    hidden: "Hidden",
    discontinued: "Discontinued",
  },
  sorts: {
    newest: "Newest",
    price_asc: "Price: low to high",
    price_desc: "Price: high to low",
    best_selling: "Best selling",
    discount: "Biggest discount",
  },
  relations: {
    spare_part: "Spare parts",
    accessory: "Accessories",
    alternative: "Alternatives",
    similar: "Similar products",
  },
  currency: "SAR",
  vatIncluded: "VAT included",
  inStock: "In stock",
  outOfStock: "Currently unavailable",
  lowStock: (n) => `Only ${String(n)} left`,
  search: "Search",
  searchPlaceholder: "Search by product name or model code",
  searchResultsFor: (q) => `Results for “${q}”`,
  noResults: "No matching products. Try another word or remove some filters.",
  results: (n) => `${String(n)} ${n === 1 ? "product" : "products"}`,
  filters: "Filters",
  applyFilters: "Apply",
  clearFilters: "Clear filters",
  brand: "Brand",
  finish: "Finish",
  price: "Price",
  priceFrom: "From",
  priceTo: "To",
  availability: "Availability",
  onlyInStock: "In stock only",
  sortBy: "Sort by",
  categories: "Categories",
  allProducts: "All products",
  newest: "New arrivals",
  home: "Home",
  model: "Model",
  sku: "SKU",
  specs: "Specifications",
  description: "Description",
  inTheBox: "In the box",
  warranty: "Warranty",
  warrantyMonths: (n) =>
    n % 12 === 0 ? `${String(n / 12)} ${n === 12 ? "year" : "years"}` : `${String(n)} months`,
  origin: "Country of origin",
  chooseFinish: "Choose a finish",
  addToCartSoon: "Online ordering coming soon",
  prev: "Previous",
  next: "Next",
  pageOf: (p, n) => `Page ${String(p)} of ${String(n)}`,
  save: (bp) => `Save ${String(Math.floor(bp / 100))}%`,
  emptyStore: "Products will appear here once they are added from the dashboard.",
  yes: "Yes",
  no: "No",
};

/** عدّ عربي بسيط: 1 سنة، سنتان، 3–10 سنوات، 11+ سنة. */
function arCount(n: number, one: string, two: string, few: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${String(n)} ${few}`;
  return `${String(n)} ${one}`;
}

export function cm(locale: Locale): Messages {
  return locale === "en" ? en : ar;
}
