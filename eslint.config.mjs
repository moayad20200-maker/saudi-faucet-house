import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig(
  globalIgnores([
    "node_modules/",
    "dist/",
    "build/",
    "coverage/",
    ".wrangler/",
    "playwright-report/",
    "test-results/",
    "worker-configuration.d.ts",
    "public/assets/",
  ]),
  js.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["*.mjs", ".claude/hooks/*.mjs", ".githooks/*.mjs"],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["**/*.mjs", "**/*.js"],
    extends: [tseslint.configs.disableTypeChecked],
  },
);
