#!/usr/bin/env bash
# بعد كل تعديل ملف من Claude: Prettier (تنسيق) ← ESLint (فحص) ← tsc (فحص الـ types).
# لو فيه خطأ: exit 2 عشان Claude يشوفه ويصلّحه قبل ما يكمل.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-$(pwd)}" || exit 0
[ -f package.json ] && [ -d node_modules ] || exit 0

file="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const t=JSON.parse(s).tool_input||{};process.stdout.write(t.file_path||t.notebook_path||"")}catch{}})')"
[ -n "$file" ] && [ -f "$file" ] || exit 0
case "$file" in */node_modules/*|*/.git/*) exit 0 ;; esac

errors=""
case "$file" in
  *.ts|*.tsx|*.js|*.mjs|*.cjs|*.jsx|*.json|*.css|*.html|*.yml|*.yaml)
    out="$(npx --no-install prettier --write --ignore-unknown "$file" 2>&1)" || errors+=$'\n'"=== Prettier ==="$'\n'"$out" ;;
esac
case "$file" in
  *.ts|*.tsx|*.js|*.mjs|*.cjs|*.jsx)
    out="$(npx --no-install eslint --no-warn-ignored "$file" 2>&1)" || errors+=$'\n'"=== ESLint ==="$'\n'"$(printf '%s' "$out" | tail -40)"
    out="$(npx --no-install tsc --noEmit 2>&1)" || errors+=$'\n'"=== TypeScript (tsc) ==="$'\n'"$(printf '%s' "$out" | tail -40)" ;;
esac

if [ -n "$errors" ]; then
  printf 'فحوصات ما بعد تعديل %s فشلت، صلّحها قبل ما تكمل:%s\n' "$file" "$errors" >&2
  exit 2
fi
exit 0
