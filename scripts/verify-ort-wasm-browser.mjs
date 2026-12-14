#!/usr/bin/env node
/**
 * إثبات في متصفح حقيقي: تحميل WASM من مسار R2، التحقق من SHA-256، التخزين
 * المحلي، واستخدام النسخة المحلية في التشغيل التالي بلا أي طلب شبكة.
 *
 *   npm run dev            (في طرفية أخرى)
 *   node scripts/verify-ort-wasm-browser.mjs
 */
import { chromium } from "playwright-core";

const BASE = process.env.PREVIEW_URL ?? "http://127.0.0.1:3000";
const WATCH = "/assets/wasm/ort-wasm-simd-threaded.jsep.wasm";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();

const wasmRequests = [];
page.on("request", (request) => {
  if (request.url().includes("/assets/wasm/")) wasmRequests.push(request.url());
});

const failures = [];
const step = (name, ok, detail = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(name);
};

try {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 60_000 });

  const first = await page.evaluate(async () => {
    const mod = await import("/src/lib/ortWasm.ts");
    const started = performance.now();
    const paths = await mod.ensureOrtWasm();
    const cache = await caches.open(mod.ORT_WASM_CACHE);
    const keys = await cache.keys();
    const cached = await cache.match(mod.ortWasmCacheKey(mod.ORT_WASM_FILE));
    const bytes = cached ? (await cached.arrayBuffer()).byteLength : 0;
    return {
      wasm: paths.wasm,
      mjs: paths.mjs ?? null,
      keys: keys.map((key) => key.url),
      cachedBytes: bytes,
      ms: Math.round(performance.now() - started),
      expected: { bytes: mod.ORT_WASM_BYTES, sha: mod.ORT_WASM_SHA256 },
    };
  });

  step("WASM loaded and verified (SHA-256)", Boolean(first.wasm), `${first.ms}ms`);
  step("verified copy stored in Cache Storage", first.cachedBytes === first.expected.bytes, `${first.cachedBytes} B`);
  step("wasm and loader both cached", first.keys.length === 2, first.keys.join(", "));
  step("loaded once from the R2 path", wasmRequests.length === 1, wasmRequests[0] ?? "no request");

  await page.unrouteAll();
  await page.route("**/assets/wasm/**", (route) => route.abort());
  wasmRequests.length = 0;
  await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });

  const second = await page.evaluate(async () => {
    const mod = await import("/src/lib/ortWasm.ts");
    const paths = await mod.ensureOrtWasm();
    const stillCached = await mod.hasCachedOrtWasm();
    return { wasm: paths.wasm, stillCached };
  });

  step("second run works with the network blocked", Boolean(second.wasm));
  step("no new download on the second run", wasmRequests.length === 0, `${wasmRequests.length} request(s)`);
  step("cached copy still valid", second.stillCached === true);
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\nفشل ${failures.length} فحصًا.`);
  process.exit(1);
}
console.log("\nكل الفحوص نجحت في Chromium.");
