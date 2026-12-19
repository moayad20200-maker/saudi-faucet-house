import { describe, expect, it } from "vitest";
import { buildSearchPlan, discountBp, searchTokens, slugify } from "../../src/modules/catalog/text";

describe("catalog text helpers", () => {
  it("slugify keeps Arabic, drops diacritics and punctuation", () => {
    expect(slugify("خلّاط مطبخ — بذراع واحد!")).toBe("خلاط-مطبخ-بذراع-واحد");
    expect(slugify("  Kitchen Mixer GR-100 ")).toBe("kitchen-mixer-gr-100");
    expect(slugify("مغسلة")).toBe("مغسله");
  });

  it("tokenizes and normalizes queries", () => {
    expect(searchTokens("حنفيّة  مطبخ ٢٠")).toEqual(["حنفيه", "مطبخ", "20"]);
  });

  it("expands synonyms with OR, joins words with AND, routes short words to LIKE", () => {
    const syn = (t: string) => (t === "حنفيه" ? ["خلاط", "حنفيه"] : []);
    expect(buildSearchPlan(["حنفيه", "مطبخ", "دش", "x"], syn)).toEqual({
      match: '("حنفيه" OR "خلاط") AND "مطبخ"',
      short: ["دش"],
    });
  });

  it("escapes quotes inside FTS terms", () => {
    expect(buildSearchPlan(['ab"c'], () => []).match).toBe('"ab""c"');
  });

  it("computes discount in basis points without floats", () => {
    expect(discountBp(64900, 79900)).toBe(1877);
    expect(discountBp(100, null)).toBe(0);
    expect(discountBp(100, 90)).toBe(0);
  });
});
