import { normalizeArabic } from "../../lib/arabic-normalize";

/**
 * slug للروابط: حروف عربية/لاتينية وأرقام مفصولة بـ "-". العربي بيفضل عربي (الروابط العربية
 * أوضح للعميل السعودي)، والتشكيل والتطويل بيتشالوا.
 */
export function slugify(input: string): string {
  return normalizeArabic(input)
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

/** تفكيك جملة البحث لكلمات متوحّدة. */
export function searchTokens(query: string): string[] {
  return normalizeArabic(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 8);
}

/** الكلمة بين علامتين تنصيص لـ FTS5 (أي " جوه الكلمة بتتكرر). */
function quote(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

export interface SearchPlan {
  /** تعبير MATCH لـ FTS5 (كلمات 3 حروف أو أكتر)، أو null لو مفيش. */
  match: string | null;
  /** كلمات أقصر من 3 حروف: بتتدوّر بـ LIKE على search_text. */
  short: string[];
}

/**
 * كل كلمة بتتوسّع بمرادفاتها (OR)، والكلمات مع بعض AND.
 * trigram في FTS5 محتاج 3 حروف على الأقل (توثيق Cloudflare D1).
 */
export function buildSearchPlan(
  tokens: readonly string[],
  synonymsOf: (token: string) => readonly string[],
): SearchPlan {
  const groups: string[] = [];
  const short: string[] = [];
  for (const token of tokens) {
    const terms = [...new Set([token, ...synonymsOf(token)])].filter(
      (t) => Array.from(t).length >= 3,
    );
    // حرف واحد ما بيفيدش في البحث (بيطابق كل حاجة تقريباً)، فبيتشال.
    if (terms.length === 0) {
      if (Array.from(token).length >= 2) short.push(token);
    } else
      groups.push(
        terms.length === 1 ? quote(terms[0] ?? "") : `(${terms.map(quote).join(" OR ")})`,
      );
  }
  return { match: groups.length ? groups.join(" AND ") : null, short };
}

/** نسبة الخصم بالـ basis points (1% = 100) من غير float. */
export function discountBp(price: number, compareAt: number | null): number {
  if (compareAt === null || compareAt <= price || compareAt <= 0) return 0;
  return Math.floor(((compareAt - price) * 10_000) / compareAt);
}
