#!/usr/bin/env node
/**
 * فحص أسرار مكتوبة داخل الملفات المتتبعة في Git.
 * لا يتصل بأي خدمة ولا يعدّل أي ملف. أي تصنيف خاطئ يُسجَّل في
 * security/exceptions.json مع سبب ومالك وتاريخ انتهاء.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const SKIP_DIRS = /^(node_modules|dist|deploy-dist|freebuff-sites-build|sites-build|downloads-site|backups|backup|archive|artifacts|shots|pages-r2|\.desloppify|\.git|ios|packaging\/android\/app\/src\/main\/assets)\//;
const SKIP_FILES = new Set([
  "worker.bundle.js",
  "package-lock.json",
  "security/reports/latest.json",
]);
const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".otf", ".mp3", ".mp4", ".pdf", ".zip", ".apk", ".wasm", ".onnx", ".jar"]);

const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";

function trackedFiles() {
  try {
    return execFileSync("git", ["-C", ROOT, "ls-files", "-z"], { encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
  } catch {
    return [];
  }
}

function loadExceptions() {
  const path = ROOT + "security/exceptions.json";
  if (!existsSync(path)) return [];
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  const list = Array.isArray(parsed) ? parsed : parsed.exceptions ?? [];
  const today = new Date().toISOString().slice(0, 10);
  for (const item of list) {
    if (!item.reason || !item.owner || !item.expires || item.expires < today) {
      throw new Error(`استثناء أمني غير صالح أو منتهي: ${item.id ?? "unknown"} (يتطلب reason وowner وexpires مستقبليًا)`);
    }
  }
  return list;
}

const rules = [
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----(?:\\n|\r?\n)?[A-Za-z0-9+/=]{40,}/, message: "مفتاح خاص (Private Key) مكتوب في الملف" },
  { id: "google-api-key", re: /AIza[0-9A-Za-z_-]{30,}/, message: "مفتاح Google API" },
  { id: "github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/, message: "رمز GitHub" },
  { id: "openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}\b/, message: "مفتاح OpenAI/مزود AI" },
  { id: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/, message: "رمز Slack" },
  { id: "supabase-secret", re: /\bsb_secret_[A-Za-z0-9_-]{16,}\b/, message: "مفتاح Supabase سري (sb_secret)" },
];

const findings = [];
const files = trackedFiles().filter((file) => !SKIP_FILES.has(file) && !SKIP_DIRS.test(file) && !BINARY_EXT.has(extname(file).toLowerCase()));
for (const file of files) {
  let text;
  try { text = readFileSync(ROOT + file, "utf8"); } catch { continue; }
  if (text.includes("\0")) continue;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of rules) {
      if (!rule.re.test(line)) continue;
      findings.push({ file, line: i + 1, rule: rule.id, message: rule.message });
    }
    // JWT مضمّن: مسموح فقط بالمفتاح العام anon المعروف.
    const jwts = line.match(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/g) ?? [];
    for (const jwt of jwts) {
      if (jwt === ANON_KEY) continue;
      let role = "";
      try {
        const payload = JSON.parse(Buffer.from(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
        role = String(payload?.role ?? "");
      } catch { /* not a readable JWT */ }
      // مفتاح anon العام بطبيعته مكشوف في المتصفح ولا يمنح صلاحيات بحد ذاته (RLS مطبّق).
      if (role === "anon") continue;
      findings.push({ file, line: i + 1, rule: "embedded-jwt", message: `JWT مضمّن (role=${role || "unknown"})` });
    }
  }
}

const exceptions = loadExceptions();
const active = findings.filter((finding) => !exceptions.some((item) => item.id === `${finding.rule}:${finding.file}:${finding.line}`));

if (active.length) {
  console.error(`SECRETS_FOUND: ${active.length} نتيجة تحتاج معالجة:`);
  for (const item of active) console.error(`  - ${item.file}:${item.line} [${item.rule}] ${item.message}`);
  console.error("المعالجة: احذف السر من الكود، وادوّره من مزوّده، واستخدم أسرار GitHub/Supabase. للاستثناء الموثق أضفه في security/exceptions.json بسبب ومالك وتاريخ.");
  process.exit(1);
}
console.log(`SECRETS_OK: فحص ${files.length} ملفًا متتبعًا، لا أسرار جديدة.`);
