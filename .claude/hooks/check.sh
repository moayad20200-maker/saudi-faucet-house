#!/usr/bin/env bash
# بعد كل تعديل من Claude: يشغّل lint ثم type-check ثم الاختبارات.
# لو فشل أي واحد، يرجع exit 2 عشان Claude يشوف الخطأ ويصلّحه فوراً.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-$(pwd)}" || exit 0

input="$(cat)"
file="$(printf '%s' "$input" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(j.tool_input?.file_path||j.tool_input?.notebook_path||"")}catch{}})')"

# نتجاهل الملفات اللي ما تأثر على الكود (توثيق وإعدادات Claude نفسها)
case "$file" in
  *.md|*.txt|*/.claude/*|*/.git/*|"") exit 0 ;;
esac

[ -f package.json ] || exit 0   # لسه ما فيه مشروع (قبل المرحلة 0) → لا شي يتفحص

has_script() { node -e "process.exit(require('./package.json').scripts?.['$1']?0:1)"; }

failed=0; report=""
for s in lint typecheck test; do
  if has_script "$s"; then
    out="$(npm run --silent "$s" 2>&1)"; code=$?
    if [ $code -ne 0 ]; then
      failed=1
      report+=$'\n'"=== npm run $s فشل (exit $code) ==="$'\n'"$(printf '%s' "$out" | tail -40)"
    fi
  fi
done

if [ $failed -ne 0 ]; then
  printf 'فحوصات ما بعد التعديل فشلت بعد تعديل %s:%s\n' "$file" "$report" >&2
  exit 2
fi
exit 0
