#!/usr/bin/env node
/**
 * يجهّز ملفات ONNX WASM (نسخة محلية للتحقق من البصمة) قبل النشر.
 *
 * يقرأ الملفين من node_modules/onnxruntime-web/dist (نفس النسخة المثبّتة في
 * package-lock) ويقارن الحجم والبصمة بالثوابت في src/lib/ortWasm.ts.
 *
 * التشغيل: node scripts/stage-ort-wasm.mjs
 */
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = resolve(ROOT, "node_modules/onnxruntime-web/dist");
const TARGET = resolve(ROOT, "pages-r2/offline/v1/runtime/ort");

const FILES = [
  {
    name: "ort-wasm-simd-threaded.jsep.wasm",
    bytes: 29_520_971,
    sha256: "5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f",
    contentType: "application/wasm",
  },
  {
    name: "ort-wasm-simd-threaded.jsep.mjs",
    bytes: 47_250,
    sha256: "7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3",
    contentType: "text/javascript; charset=utf-8",
  },
];

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

mkdirSync(TARGET, { recursive: true });
for (const entry of FILES) {
  const source = resolve(SOURCE, entry.name);
  const info = statSync(source);
  const digest = sha256(source);
  if (info.size !== entry.bytes || digest !== entry.sha256) {
    console.error(
      `فشل التحقق: ${entry.name} ${info.size} بايت / ${digest}\nالمتوقع: ${entry.bytes} بايت / ${entry.sha256}`,
    );
    process.exit(1);
  }
  copyFileSync(source, resolve(TARGET, entry.name));
  console.log(`جاهز: pages-r2/offline/v1/runtime/ort/${entry.name} (${info.size} B)`);
}
