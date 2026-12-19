import { describe, expect, it } from "vitest";
import { normalizeArabic } from "../../src/lib/arabic-normalize";
import { formatDateTime, formatHijriDate } from "../../src/lib/dates";
import { hashPassword, timingSafeEqual, verifyPassword } from "../../src/lib/crypto";

describe("normalizeArabic", () => {
  it("unifies alef, yaa, taa marbuta and strips diacritics/tatweel", () => {
    expect(normalizeArabic("خلّاط مطبـــخ")).toBe("خلاط مطبخ");
    expect(normalizeArabic("أدوات إضافية آمنة")).toBe("ادوات اضافيه امنه");
    expect(normalizeArabic("شطّافة")).toBe(normalizeArabic("شطافه"));
    expect(normalizeArabic("مستشفى")).toBe("مستشفي");
  });

  it("converts Arabic digits and lowercases Latin", () => {
    expect(normalizeArabic("موديل ٣٥ GROHE")).toBe("موديل 35 grohe");
  });
});

describe("dates (Asia/Riyadh)", () => {
  const ms = Date.UTC(2026, 11, 19, 21, 30); // 2026-12-19 21:30 UTC = 2026-12-20 00:30 الرياض

  it("shows Riyadh time, not UTC", () => {
    expect(formatDateTime(ms, "en")).toContain("20 Dec 2026");
    expect(formatDateTime(ms, "en")).toContain("00:30");
  });

  it("formats the Umm al-Qura Hijri date", () => {
    const hijri = formatHijriDate(ms, "en");
    expect(hijri).toMatch(/1448/);
  });
});

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const stored = await hashPassword("correct horse battery", "pepper-1", 1000);
    expect(stored.startsWith("pbkdf2-sha256$1000$")).toBe(true);
    expect(await verifyPassword("correct horse battery", "pepper-1", stored)).toBe(true);
    expect(await verifyPassword("wrong", "pepper-1", stored)).toBe(false);
    expect(await verifyPassword("correct horse battery", "other-pepper", stored)).toBe(false);
    expect(await verifyPassword("x", "p", "garbage")).toBe(false);
  });

  it("compares strings in constant time semantics", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
