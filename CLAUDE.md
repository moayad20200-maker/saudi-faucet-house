# ملاحظات المشروع لـ Claude

- بعد كل تعديل يشتغل hook (`.claude/hooks/check.sh`) ينفّذ `npm run lint` ثم `npm run typecheck` ثم `npm test`.
  لو فشل أي واحد، صلّح الخطأ قبل ما تكمل. لازم يكون في package.json سكربتات بهالأسماء بالضبط: `lint`, `typecheck`, `test`.
- خوادم MCP في `.mcp.json`: cloudflare (API كامل)، cloudflare-docs، context7 (توثيق مكتبات محدّث)، playwright (متصفح).
  استخدم context7 قبل ما تكتب كود لمكتبة أو تغيّر إصدارها.
- ما نرفع أي أسرار (`.env`, `.dev.vars`) على Git.
