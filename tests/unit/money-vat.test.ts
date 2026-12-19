import { describe, expect, it } from "vitest";
import { formatAmount, halalas, parseRiyals } from "../../src/lib/money";
import { allocateDiscount, documentTotals, lineTotals, vatFromGross } from "../../src/lib/vat";

const h = halalas;

describe("money", () => {
  it("rejects non-integer amounts", () => {
    expect(() => h(10.5)).toThrow(RangeError);
  });

  it("parses riyal strings in Latin and Arabic digits without floats", () => {
    expect(parseRiyals("1,234.5")).toBe(123450);
    expect(parseRiyals("١٢٣٫٤٥")).toBe(12345);
    expect(parseRiyals("99")).toBe(9900);
    expect(() => parseRiyals("1.234")).toThrow();
    expect(() => parseRiyals("abc")).toThrow();
  });

  it("formats amounts", () => {
    expect(formatAmount(h(123450))).toBe("1,234.50");
    expect(formatAmount(h(5))).toBe("0.05");
    expect(formatAmount(h(-250))).toBe("-2.50");
  });
});

describe("VAT (15% inclusive, half-up per line)", () => {
  // حسابات يدوية: vat = gross × 15/115
  it.each([
    [11500, 1500], // 115.00 ر.س ← 15.00 بالظبط
    [1000, 130], // 10.00 ← 1.3043 ← 1.30
    [3000, 391], // 30.00 ← 3.9130 ← 3.91
    [100, 13], // 1.00 ← 0.1304 ← 0.13
    [23, 3], // 0.23 ← 0.03 (0.0300)
    [19, 2], // 0.19 ← 0.0248 ← 0.02
    [0, 0],
  ])("gross %i → vat %i", (gross, vat) => {
    expect(vatFromGross(h(gross))).toBe(vat);
  });

  it("matches exact rational rounding for every amount up to 100 SAR", () => {
    for (let g = 0; g <= 10000; g++) {
      const exactTimes115 = g * 15; // vat × 115 الحقيقي
      const expected = Math.floor((2 * exactTimes115 + 115) / 230); // half-up
      expect(vatFromGross(h(g))).toBe(expected);
    }
  });

  it("computes line totals with discount and keeps gross = net + vat", () => {
    const t = lineTotals({ unitPrice: h(1000), qty: 3, discount: h(500) });
    expect(t.gross).toBe(2500);
    expect(t.vat).toBe(326); // 2500×15/115 = 326.09
    expect(t.net + t.vat).toBe(t.gross);
  });

  it("rejects a discount above the line total, a negative discount, or a negative price", () => {
    expect(() => lineTotals({ unitPrice: h(1000), qty: 1, discount: h(5000) })).toThrow(RangeError);
    expect(() => lineTotals({ unitPrice: h(1000), qty: 1, discount: h(-1) })).toThrow(RangeError);
    expect(() => lineTotals({ unitPrice: h(-1), qty: 1 })).toThrow(RangeError);
    expect(lineTotals({ unitPrice: h(1000), qty: 1, discount: h(1000) }).gross).toBe(0);
  });

  it("document VAT is the sum of line VATs (3 × 10.00 SAR as separate lines = 3.90)", () => {
    const doc = documentTotals([
      { unitPrice: h(1000), qty: 1 },
      { unitPrice: h(1000), qty: 1 },
      { unitPrice: h(1000), qty: 1 },
    ]);
    expect(doc.vat).toBe(390);
    expect(doc.gross).toBe(3000);
    expect(doc.net + doc.vat).toBe(doc.gross);
  });

  it("rejects invalid quantities", () => {
    expect(() => lineTotals({ unitPrice: h(100), qty: 0 })).toThrow();
    expect(() => lineTotals({ unitPrice: h(100), qty: 1.5 })).toThrow();
  });
});

describe("allocateDiscount (largest remainder)", () => {
  it("allocates the exact discount", () => {
    const parts = allocateDiscount(h(100), [h(1000), h(1000), h(1000)]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    expect(parts).toEqual([34, 33, 33]);
  });

  it("rejects a discount above the total or negative weights; full discount is exact", () => {
    expect(() => allocateDiscount(h(5000), [h(1000), h(2000)])).toThrow(RangeError);
    expect(() => allocateDiscount(h(10), [h(100), h(-5)])).toThrow(RangeError);
    expect(allocateDiscount(h(3000), [h(1000), h(2000)])).toEqual([1000, 2000]);
    expect(allocateDiscount(h(0), [h(0), h(0)])).toEqual([0, 0]);
  });

  it("stays exact for very large orders (no float overflow)", () => {
    const weights = [h(9_000_000_000), h(1_000_000_001), h(7)];
    const parts = allocateDiscount(h(3_333_333_333), weights);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(3_333_333_333);
  });
});
