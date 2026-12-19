import { readdirSync, readFileSync } from "node:fs";

/** تطبيق كل ملفات migrations/*.sql بالترتيب على قاعدة D1 (في الذاكرة) للاختبار. */
export async function applyMigrations(db: D1Database): Promise<void> {
  const files = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    const statements = readFileSync(`migrations/${f}`, "utf8")
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.replace(/--.*$/gm, "").trim().length > 0);
    for (const s of statements) await db.prepare(s).run();
  }
}
