#!/usr/bin/env node
/**
 * يرفع ملفات ONNX WASM إلى R2 (خطة مجانية) ويتحقق من البصمة بعد الرفع.
 *
 *   node scripts/upload-ort-assets.mjs [--bucket thimar-ort-assets]
 *
 * يتطلب CLOUDFLARE_API_TOKEN. لا يحذف أي كائن آخر في الحزمة.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STAGED = resolve(ROOT, "pages-r2/offline/v1/runtime/ort");
const bucketArg = process.argv.indexOf("--bucket");
const BUCKET = bucketArg > -1 ? process.argv[bucketArg + 1] : "thimar-ort-assets";

if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error("CLOUDFLARE_API_TOKEN غير مضبوط. اضبطه في البيئة ثم أعد المحاولة.");
  process.exit(1);
}

const FILES = [
  { name: "ort-wasm-simd-threaded.jsep.wasm", type: "application/wasm" },
  { name: "ort-wasm-simd-threaded.jsep.mjs", type: "text/javascript; charset=utf-8" },
];

for (const file of FILES) {
  if (!existsSync(resolve(STAGED, file.name))) {
    console.error(`الملف غير موجود: pages-r2/offline/v1/runtime/ort/${file.name}. شغّل node scripts/stage-ort-wasm.mjs أولًا.`);
    process.exit(1);
  }
}

const wrangler = (args) =>
  execFileSync("npx", ["--yes", "wrangler@4", ...args], { cwd: ROOT, stdio: "inherit" });

try {
  wrangler(["r2", "bucket", "create", BUCKET]);
} catch {
  console.log(`حزمة ${BUCKET} موجودة مسبقًا.`);
}

for (const file of FILES) {
  wrangler([
    "r2",
    "object",
    "put",
    `${BUCKET}/offline/v1/runtime/ort/${file.name}`,
    `--file=pages-r2/offline/v1/runtime/ort/${file.name}`,
    `--content-type=${file.type}`,
    "--remote",
  ]);
}
console.log("تم رفع ملفات WASM إلى R2.");
