#!/usr/bin/env bash
# قبل أي commit أو push أو deploy من Claude: فحص الأسرار + التنسيق + lint + types + كل الاختبارات.
# لو أي حاجة فشلت: exit 2 = العملية تتمنع وما تكملش.
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-$(pwd)}" || exit 0
cmd="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).tool_input?.command||"")}catch{}})')"

if ! printf '%s' "$cmd" | grep -Eq '(^|[;&|[:space:]])(git[[:space:]]+(-[^[:space:]]+[[:space:]]+)*(commit|push)|wrangler[[:space:]]+(deploy|publish|versions[[:space:]]+deploy)|npm[[:space:]]+run[[:space:]]+deploy)'; then
  exit 0
fi
[ -f package.json ] && [ -d node_modules ] || exit 0

if printf '%s' "$cmd" | grep -Eq 'git[[:space:]].*commit'; then
  # يفحص الملفات المتجهّزة، والملفات اللي `git commit -a` هيضيفها
  if printf '%s' "$cmd" | grep -Eq 'commit[^;&|]*[[:space:]]-[a-zA-Z]*a'; then git add -u --dry-run >/dev/null 2>&1; fi
  node .claude/hooks/secret-scan.mjs --staged || { echo "⛔ الـ commit اتمنع بسبب أسرار في الملفات." >&2; exit 2; }
fi

out="$(npm run --silent check 2>&1)" || {
  printf '⛔ العملية (%s) اتمنعت لأن الفحوصات أو الاختبارات فشلت:\n%s\n' "$cmd" "$(printf '%s' "$out" | tail -60)" >&2
  exit 2
}
exit 0
