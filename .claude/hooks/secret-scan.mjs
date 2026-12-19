#!/usr/bin/env node
// فاحص الأسرار: يمنع كتابة مفاتيح/توكنات/كلمات سر في الكود أو في Git.
// الاستخدام:
//   node secret-scan.mjs --pre-edit   ← Claude hook (يقرا JSON من stdin)، exit 2 = منع
//   node secret-scan.mjs --staged     ← git pre-commit (يفحص التعديلات المتجهّزة للـ commit)
// لو سطر فيه قيمة تجريبية مقصودة، حط عليه التعليق: secret-scan:allow
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

export const RULES = [
  {
    name: "Private key",
    re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY( BLOCK)?-----/,
  },
  { name: "AWS access key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  {
    name: "GitHub token",
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b/,
  },
  { name: "Stripe/Moyasar-style secret key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "Telegram bot token", re: /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: "Anthropic/OpenAI key", re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { name: "Context7 key", re: /\bctx7sk-[A-Za-z0-9-]{20,}\b/ },
  { name: "URL with password", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s:/@]{6,}@[^\s]+/i },
  {
    name: "Hard-coded secret assignment",
    re: /\b[A-Za-z0-9_]*(?:secret|token|passw(?:or)?d|api[_-]?key|private[_-]?key|access[_-]?key|auth[_-]?key)[A-Za-z0-9_]*\s*[:=]\s*["'`]([^"'`\s$]{12,})["'`]/i,
    // نتجاهل القيم الواضح إنها placeholders
    skip: (m) =>
      /^(?:x+|\*+|<.*>|your[_-]|example|changeme|placeholder|dummy|test|proxy-injected)/i.test(
        m[1] ?? "",
      ),
  },
];

// ملفات الأسرار المحلية (متجاهلة في git): مسموح نكتب فيها
const LOCAL_SECRET_FILES = /^(?:\.dev\.vars(?:\..+)?|\.env(?:\.(?!example$).+)?)$/;

/** @param {string} text @returns {{rule:string,line:number,preview:string}[]} */
export function scanText(text) {
  const findings = [];
  text.split("\n").forEach((line, i) => {
    if (line.includes("secret-scan:allow")) return;
    for (const r of RULES) {
      const m = r.re.exec(line);
      if (m && !(r.skip && r.skip(m))) {
        findings.push({
          rule: r.name,
          line: i + 1,
          preview: line
            .trim()
            .slice(0, 60)
            .replace(/[A-Za-z0-9]{6}(?=[A-Za-z0-9]{4})/g, "******"),
        });
      }
    }
  });
  return findings;
}

export function isLocalSecretFile(path) {
  return LOCAL_SECRET_FILES.test(basename(path || ""));
}

function report(findings, where) {
  const lines = findings.map((f) => `  - ${where(f)}: ${f.rule}  →  ${f.preview}`);
  process.stderr.write(
    `⛔ تم منع العملية: فيه سر (مفتاح/توكن/كلمة سر) مكتوب في الكود:\n${lines.join("\n")}\n` +
      `الأسرار مكانها Wrangler Secrets (wrangler secret put) أو .dev.vars محلياً، والكود يقراها من env.\n` +
      `لو دي قيمة تجريبية مش حقيقية، حط على السطر التعليق secret-scan:allow\n`,
  );
}

function preEdit() {
  const input = JSON.parse(readFileSync(0, "utf8") || "{}");
  const t = input.tool_input ?? {};
  const path = t.file_path ?? t.notebook_path ?? "";
  if (isLocalSecretFile(path)) return 0;
  const chunks = [
    t.content,
    t.new_string,
    t.new_source,
    ...(t.edits ?? []).map((e) => e.new_string),
  ].filter(Boolean);
  const findings = scanText(chunks.join("\n"));
  if (findings.length) {
    report(findings, (f) => `${path} (سطر ~${f.line})`);
    return 2;
  }
  return 0;
}

function staged() {
  const files = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  const all = [];
  for (const f of files) {
    if (isLocalSecretFile(f)) {
      all.push({ file: f, rule: "ملف أسرار محلي ما ينفعش يترفع على Git", line: 0, preview: f });
      continue;
    }
    const diff = execFileSync("git", ["diff", "--cached", "-U0", "--", f], { encoding: "utf8" });
    const added = diff
      .split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .map((l) => l.slice(1));
    for (const x of scanText(added.join("\n"))) all.push({ file: f, ...x });
  }
  if (all.length) {
    report(all, (f) => f.file);
    return 1;
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv[2];
  process.exit(mode === "--pre-edit" ? preEdit() : mode === "--staged" ? staged() : 0);
}
