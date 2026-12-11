#!/usr/bin/env node
/**
 * ينشر واجهة ثمار على Cloudflare Pages (الخطة المجانية).
 *
 * الخطوات:
 *  1. يتحقق أن dist لا يحوي أي ملف أكبر من 25 MiB (حد Cloudflare).
 *  2. ينشئ مشروع Pages إن لم يكن موجودًا.
 *  3. ينشر dist مع دوال Cloudflare Pages (functions/).
 *
 * يتطلب متغير البيئة CLOUDFLARE_API_TOKEN (وحساب Cloudflare)، ولا يمسّ
 * الموقع الحالي على Freebuff Sites.
 *
 * التشغيل: node scripts/deploy-pages.mjs
 */
import { execFileSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = resolve(ROOT, "dist");
const PROJECT = process.env.PAGES_PROJECT ?? "thimar";
const BRANCH = process.env.PAGES_BRANCH ?? "main";
const MAX_BYTES = 25 * 1024 * 1024;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    const info = statSync(full);
    if (info.isDirectory()) out.push(...walk(full));
    else out.push({ path: full, size: info.size });
  }
  return out;
}

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error("CLOUDFLARE_API_TOKEN غير مضبوط. اضبطه في البيئة ثم أعد المحاولة.");
  process.exit(1);
}

const files = walk(DIST);
const oversized = files.filter((file) => file.size > MAX_BYTES);
if (oversized.length > 0) {
  for (const file of oversized) console.error(`كبير جدًا: ${file.path} (${file.size} B)`);
  process.exit(1);
}
console.log(`dist جاهز: ${files.length} ملفًا، أكبر ملف ${Math.max(...files.map((f) => f.size))} بايت.`);

const wrangler = (args) =>
  execFileSync("npx", ["--yes", "wrangler@4", ...args], { cwd: ROOT, stdio: "inherit" });

try {
  wrangler(["pages", "project", "create", PROJECT, "--production-branch", BRANCH]);
} catch {
  console.log(`مشروع ${PROJECT} موجود مسبقًا — نكمل النشر.`);
}

wrangler([
  "pages",
  "deploy",
  "dist",
  "--project-name",
  PROJECT,
  "--branch",
  BRANCH,
  "--commit-dirty=true",
]);
