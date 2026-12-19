import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { addBusinessDays, deliveryWindow, riyadhDate } from "../../src/lib/delivery";
import { halalas as h } from "../../src/lib/money";
import { formatSaudiMobile, normalizeSaudiMobile, whatsappLink } from "../../src/lib/phone";
import { chargeableKg, couponDiscount, quote } from "../../src/modules/checkout/pricing";
import {
  chainHash,
  decodeTlv,
  GENESIS_HASH,
  zatcaQrBase64,
  zatcaTimestamp,
} from "../../src/modules/invoicing/zatca";

describe("Saudi mobile", () => {
  it.each([
    ["0501234567", "+966501234567"],
    ["501234567", "+966501234567"],
    ["+966 50 123 4567", "+966501234567"],
    ["00966501234567", "+966501234567"],
    ["966-55-123-4567", "+966551234567"],
    ["٠٥٠١٢٣٤٥٦٧", "+966501234567"],
  ])("normalizes %s", (input, out) => {
    expect(normalizeSaudiMobile(input)).toBe(out);
  });

  it.each(["0112345678", "05012345", "+201001234567", "05o1234567", ""])("rejects %s", (input) => {
    expect(normalizeSaudiMobile(input)).toBeNull();
  });

  it("formats and links", () => {
    expect(formatSaudiMobile("+966501234567")).toBe("050 123 4567");
    expect(whatsappLink("+966501234567", "طلب 1")).toBe(
      "https://wa.me/966501234567?text=%D8%B7%D9%84%D8%A8%201",
    );
  });
});

describe("delivery days (Fri/Sat weekend + holidays)", () => {
  const none = new Set<string>();
  it("uses the Riyadh date, not UTC", () => {
    // 2026-12-19 22:30 UTC = 2026-12-20 01:30 في الرياض
    expect(riyadhDate(Date.UTC(2026, 11, 19, 22, 30))).toBe("2026-12-20");
  });
  it("skips Friday and Saturday", () => {
    // 2026-12-17 خميس ← يوم عمل واحد = الأحد 20
    expect(addBusinessDays("2026-12-17", 1, none)).toBe("2026-12-20");
    // جمعة + 0 أيام ← أول يوم عمل = الأحد
    expect(addBusinessDays("2026-12-18", 0, none)).toBe("2026-12-20");
  });
  it("skips holidays set in admin", () => {
    expect(addBusinessDays("2026-12-17", 1, new Set(["2026-12-20"]))).toBe("2026-12-21");
  });
  it("builds a window from processing + min/max days", () => {
    // الأحد 2026-12-20 الساعة 9 الصبح بالرياض، تجهيز يوم + 2–4 أيام
    const w = deliveryWindow(Date.UTC(2026, 11, 20, 6), 1, 2, 4, none);
    expect(w).toEqual({ from: "2026-12-23", to: "2026-12-27" });
  });
});

describe("pricing", () => {
  const settings = { freeShippingThresholdHalalas: null, codFeeHalalas: h(0) };
  const rate = { baseHalalas: h(2500), perKgHalalas: h(500) };

  it("prices a simple cart with shipping as a VAT line", () => {
    const q = quote({
      lines: [{ unitPrice: h(1000), qty: 3, weightG: 400 }],
      coupon: null,
      shipping: rate,
      settings,
      cod: true,
    });
    expect(q.subtotal).toBe(3000);
    expect(q.weightKg).toBe(2); // 1.2 كيلو ← 2
    expect(q.shipping).toBe(3000);
    expect(q.total).toBe(6000);
    // 3000 ← ضريبة 391، والشحن 3000 ← 391
    expect(q.vat).toBe(782);
    expect(q.net + q.vat).toBe(q.total);
  });

  it("applies a percent coupon with a cap and spreads it over lines exactly", () => {
    const coupon = {
      kind: "percent" as const,
      valueBp: 1000,
      valueHalalas: null,
      maxDiscountHalalas: h(5000),
      minSubtotalHalalas: null,
    };
    const q = quote({
      lines: [
        { unitPrice: h(34900), qty: 1, weightG: null },
        { unitPrice: h(8900), qty: 2, weightG: null },
      ],
      coupon,
      shipping: null,
      settings,
      cod: false,
    });
    expect(q.discount).toBe(5000); // 10% من 52700 = 5270 ← السقف 5000
    expect(q.lines.reduce((a, l) => a + l.discount, 0)).toBe(q.discount);
    expect(q.total).toBe(q.subtotal - q.discount);
  });

  it("ignores a coupon below its minimum and says why", () => {
    const q = quote({
      lines: [{ unitPrice: h(5000), qty: 1, weightG: null }],
      coupon: {
        kind: "fixed",
        valueBp: null,
        valueHalalas: h(2000),
        maxDiscountHalalas: null,
        minSubtotalHalalas: h(10000),
      },
      shipping: null,
      settings,
      cod: false,
    });
    expect(q.discount).toBe(0);
    expect(q.couponIssue).toBe("min_subtotal");
  });

  it("free shipping is checked after the discount", () => {
    const s = { freeShippingThresholdHalalas: h(30000), codFeeHalalas: h(1500) };
    const fixed = {
      kind: "fixed" as const,
      valueBp: null,
      valueHalalas: h(1000),
      maxDiscountHalalas: null,
      minSubtotalHalalas: null,
    };
    const q = quote({
      lines: [{ unitPrice: h(30000), qty: 1, weightG: 1000 }],
      coupon: fixed,
      shipping: rate,
      settings: s,
      cod: true,
    });
    expect(q.freeShipping).toBe(false);
    expect(q.toFreeShipping).toBe(1000);
    expect(q.shipping).toBe(2500);
    expect(q.codFee).toBe(1500);
    expect(q.total).toBe(29000 + 2500 + 1500);
    const free = quote({
      lines: [{ unitPrice: h(30000), qty: 1, weightG: 1000 }],
      coupon: null,
      shipping: rate,
      settings: s,
      cod: false,
    });
    expect(free.freeShipping).toBe(true);
    expect(free.shipping).toBe(0);
    expect(free.toFreeShipping).toBeNull();
  });

  it("never discounts more than the subtotal", () => {
    expect(
      couponDiscount(
        {
          kind: "fixed",
          valueBp: null,
          valueHalalas: h(99999),
          maxDiscountHalalas: null,
          minSubtotalHalalas: null,
        },
        h(500),
      ),
    ).toBe(500);
  });

  it("chargeable weight is at least one kilo", () => {
    expect(chargeableKg([{ unitPrice: h(1), qty: 1, weightG: null }])).toBe(1);
    expect(chargeableKg([{ unitPrice: h(1), qty: 3, weightG: 1001 }])).toBe(4);
  });

  it("rejects an empty cart", () => {
    expect(() => quote({ lines: [], coupon: null, shipping: null, settings, cod: true })).toThrow();
  });
});

describe("ZATCA QR and hash chain", () => {
  const fields = {
    sellerName: "مؤسسة تجريبية",
    vatNumber: "310122393500003",
    issuedAtMs: Date.UTC(2026, 11, 20, 7, 30, 0, 123),
    totalHalalas: h(115000),
    vatHalalas: h(15000),
  };

  it("encodes the 5 TLV fields in order and round-trips", () => {
    const b64 = zatcaQrBase64(fields);
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const tlv = decodeTlv(bytes);
    expect([...tlv.keys()]).toEqual([1, 2, 3, 4, 5]);
    expect(tlv.get(1)).toBe("مؤسسة تجريبية");
    expect(tlv.get(2)).toBe("310122393500003");
    expect(tlv.get(3)).toBe("2026-12-20T07:30:00Z");
    expect(tlv.get(4)).toBe("1150.00");
    expect(tlv.get(5)).toBe("150.00");
    // الطول بالبايت مش بعدد الحروف (العربي 2 بايت للحرف)
    expect(bytes[1]).toBe(new TextEncoder().encode("مؤسسة تجريبية").length);
  });

  it("refuses an invalid VAT number", () => {
    expect(() => zatcaQrBase64({ ...fields, vatNumber: "123" })).toThrow();
  });

  it("timestamp has no milliseconds", () => {
    expect(zatcaTimestamp(fields.issuedAtMs)).toBe("2026-12-20T07:30:00Z");
  });

  it("genesis hash is SHA-256 of '0' and the chain changes with any edit", async () => {
    expect(GENESIS_HASH).toBe(createHash("sha256").update("0").digest("hex"));
    const a = await chainHash(GENESIS_HASH, { seq: 1, total: 100, b: [1, 2] });
    const same = await chainHash(GENESIS_HASH, { b: [1, 2], total: 100, seq: 1 });
    const edited = await chainHash(GENESIS_HASH, { seq: 1, total: 101, b: [1, 2] });
    expect(a).toBe(same);
    expect(a).not.toBe(edited);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("turnstileMode", () => {
  it("مفتاح واحد من الاتنين = إعداد ناقص", async () => {
    const { turnstileMode } = await import("../../src/lib/security/turnstile");
    expect(turnstileMode("production", "s", "k")).toBe("enforce");
    expect(turnstileMode("development", "s", undefined)).toBe("misconfigured");
    expect(turnstileMode("development", undefined, "k")).toBe("misconfigured");
    expect(turnstileMode("development", undefined, undefined)).toBe("off");
    expect(turnstileMode("production", undefined, undefined)).toBe("misconfigured");
  });
});
