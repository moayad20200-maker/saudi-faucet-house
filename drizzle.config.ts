import { defineConfig } from "drizzle-kit";

// بنستخدم drizzle-kit لتوليد ملفات SQL بس، والتطبيق بيتعمل بـ wrangler d1 migrations apply.
export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/db/schema.ts", "./src/db/catalog.ts", "./src/db/commerce.ts"],
  out: "./migrations",
});
