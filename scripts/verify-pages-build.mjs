#!/usr/bin/env node
/**
 * يتحقق أن مخرجات البناء صالحة لنشر Cloudflare Pages على الخطة المجانية.
 *
 *   node scripts/verify-pages-build.mjs
 *
 * الشروط:
 *  - لا ملف أكبر من 25 MiB (25 * 1024 * 1024) — سبب خطأ «Asset too large».
 *  - لا ملف ONNX WASM داخل dist (يُحمَّل من jsDelivr).
 *  - ملف WASM المجهّز تطابق البصمة المتوقعة (للتحقق).
 *  - عدد الملفات أقل من 20,000 (حد Pages).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = resolve(ROOT, "dist");
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20_000;

const EXPECTED_WASM = {
  bytes: 29_520_971,
  sha256: "5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f",
};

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

const problems = [];
if (!existsSync(DIST)) {
  console.error("dist غير موجود. شغّل npm run build أولًا.");
  process.exit(1);
}

const files = walk(DIST);
const oversized = files.filter((file) => file.size > MAX_BYTES);
for (const file of oversized) {
  problems.push(`ملف أكبر من 25 MiB: ${relative(ROOT, file.path)} (${file.size} B)`);
}
if (files.length >= MAX_FILES) problems.push(`عدد الملفات ${files.length} يتجاوز حد Pages (20,000).`);

const bundledWasm = files.filter((file) => /ort-wasm-.*\.wasm$/i.test(file.path));
for (const file of bundledWasm) {
  problems.push(`WASM ما زال داخل dist: ${relative(ROOT, file.path)} — يجب أن يُحمَّل من jsDelivr.`);
}

const staged = resolve(ROOT, "pages-r2/offline/v1/runtime/ort/ort-wasm-simd-threaded.jsep.wasm");
if (!existsSync(staged)) {
  problems.push("نسخة WASM المجهّزة مفقودة. شغّل node scripts/stage-ort-wasm.mjs.");
} else {
  const info = statSync(staged);
  const digest = createHash("sha256").update(readFileSync(staged)).digest("hex");
  if (info.size !== EXPECTED_WASM.bytes || digest !== EXPECTED_WASM.sha256) {
    problems.push(`بصمة نسخة WASM غير مطابقة: ${info.size} B / ${digest}`);
  }
}

const largest = files.reduce((max, file) => (file.size > max ? file.size : max), 0);
console.log(
  `dist: ${files.length} ملفًا، ${(files.reduce((sum, f) => sum + f.size, 0) / 1048576).toFixed(1)} MiB، أكبر ملف ${largest} بايت.`,
);

if (problems.length > 0) {
  for (const problem of problems) console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log("✓ مخرجات البناء صالحة لـCloudflare Pages، وWASM مجهّز (محليًا) بالبصمة الصحيحة.");
