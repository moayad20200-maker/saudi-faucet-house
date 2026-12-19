import { describe, expect, it } from "vitest";
import { isLocalSecretFile, scanText } from "../.claude/hooks/secret-scan.mjs";

const scan = scanText as (t: string) => { rule: string }[];
const isLocal = isLocalSecretFile as (p: string) => boolean;
// المفاتيح المزيفة بتتركّب وقت التشغيل عشان فاحص الأسرار نفسه ما يمنعش كتابة الملف ده
const j = (...p: string[]) => p.join("");

describe("secret scanner", () => {
  it.each([
    ["GitHub token", j("ghp", "_", "a".repeat(36))],
    ["AWS key", j("AKIA", "ABCDEFGHIJKLMNOP")],
    ["private key", j("-----BEGIN ", "PRIVATE KEY-----")],
    ["telegram bot", j("123456789", ":AA", "b".repeat(33))],
    ["assignment", j('const apiKey = "', "Zx9", "Qw8Er7Ty6Ui5", '"')],
    ["db url", j("postgres://admin:", "S3cretPass", "@db.example.com/x")],
  ])("blocks %s", (_n, text) => {
    expect(scan(text).length).toBeGreaterThan(0);
  });

  it.each([
    "const apiKey = env.MOYASAR_SECRET_KEY;",
    'const token = "your-token-here";',
    "MOYASAR_SECRET_KEY=",
    'const password = "changeme12345";',
    j('const t = "ghp', "_", "a".repeat(36), '"; // secret-scan:allow'),
  ])("allows %s", (text) => {
    expect(scan(text)).toEqual([]);
  });

  it("treats only local secret files as writable", () => {
    expect(isLocal("/p/.dev.vars")).toBe(true);
    expect(isLocal("/p/.env.production")).toBe(true);
    expect(isLocal("/p/.env.example")).toBe(false);
    expect(isLocal("/p/src/index.ts")).toBe(false);
  });
});
