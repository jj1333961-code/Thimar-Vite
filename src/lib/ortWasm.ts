/*
 * runtime ONNX Runtime Web (WASM) — تحميل مرة واحدة، تحقق SHA-256، وتخزين محلي.
 *
 * سبب وجود هذا الملف: ملف `ort-wasm-simd-threaded.jsep.wasm` حجمه 29.5 م.ب،
 * وحد Cloudflare لكل ملف 25 م.ب. لذلك لا يُشحن داخل حزمة الموقع. يُحمَّل من
 * مصادر خارجية مجانية (jsDelivr ← cdnjs) ويُخزَّن محليًا في Cache Storage
 * للاستخدام دون اتصال. في التطوير يُخدم من node_modules على `/assets/wasm/*`.
 * ترتيب المصادر: نسخة الحزمة المضمَّنة ← نفس النطاق ← رابط R2 المضبوط في البناء
 * (VITE_ORT_WASM_BASE) ← cdnjs (احتياطي للموقع الحالي على Freebuff Sites).
 *
 * لا يُستخدم أي ملف قبل التحقق من حجمه وبصمته. والنسخة المتحقَّقة تُحفظ في
 * Cache Storage، فلا يُنزَّل الملف مرة أخرى في كل فتح للتطبيق.
 */

export const ORT_WASM_FILE = "ort-wasm-simd-threaded.jsep.wasm";
export const ORT_LOADER_FILE = "ort-wasm-simd-threaded.jsep.mjs";

export const ORT_WASM_BYTES = 29_520_971;
export const ORT_WASM_SHA256 = "5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f";
export const ORT_LOADER_BYTES = 47_250;
export const ORT_LOADER_SHA256 = "7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3";

/** اسم مخزن Cache Storage. تغيّر الرقم يبطل النسخ القديمة بعد ترقية ORT. */
export const ORT_WASM_CACHE = "thimar-ort-wasm-v2";

/** مفتاح ثابت داخل المخزن: لا يتغير بتغيّر مصدر التحميل. */
const CACHE_KEY_ROOT = "https://ort-wasm.thimar.invalid/";

const JSDELIVR_BASE = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist";
const CDNJS_BASE = "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.31.1";

/** روابط قاعدة التحميل بالترتيب. كلها تُتحقق بالبصمة نفسها. */
export function ortWasmBases(): string[] {
  const env = ((import.meta as unknown as { env?: Record<string, unknown> }).env ?? {}) as Record<
    string,
    unknown
  >;
  const configured = String(env.VITE_ORT_WASM_BASE ?? "").trim();
  const bases = ["/assets/wasm"];
  if (configured) bases.push(configured);
  bases.push(JSDELIVR_BASE);
  bases.push(CDNJS_BASE);
  return Array.from(new Set(bases.map((base) => base.replace(/\/+$/, "")).filter(Boolean)));
}

export function ortWasmCacheKey(file: string): string {
  return `${CACHE_KEY_ROOT}${file}`;
}

export type OrtWasmPaths = { wasm: string; mjs?: string };

/** التحقق من الحجم والبصمة فقط — قابل للاختبار بلا شبكة. */
export async function verifyOrtBytes(
  bytes: ArrayBuffer,
  expectedBytes: number,
  expectedSha256: string,
): Promise<boolean> {
  if (bytes.byteLength !== expectedBytes) return false;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("التحقق من سلامة ملف WASM يحتاج WebCrypto، وهو غير متاح في هذا العرض.");
  }
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex === expectedSha256;
}

async function openWasmCache(): Promise<Cache | null> {
  try {
    if (typeof caches === "undefined") return null;
    return await caches.open(ORT_WASM_CACHE);
  } catch {
    return null;
  }
}

function objectUrl(bytes: ArrayBuffer, type: string): string {
  return URL.createObjectURL(new Blob([bytes], { type }));
}

/** يقرأ نسخة متحقَّقة من المخزن المحلي، ويحذفها إن فسدت. */
async function readCached(
  cache: Cache | null,
  file: string,
  bytes: number,
  sha256: string,
): Promise<ArrayBuffer | null> {
  if (!cache) return null;
  const key = ortWasmCacheKey(file);
  const hit = await cache.match(key);
  if (!hit) return null;
  const data = await hit.arrayBuffer();
  if (await verifyOrtBytes(data, bytes, sha256)) return data;
  await cache.delete(key);
  return null;
}

async function downloadVerified(
  cache: Cache | null,
  file: string,
  bytes: number,
  sha256: string,
  contentType: string,
): Promise<ArrayBuffer | null> {
  const bases = ortWasmBases();
  for (const base of bases) {
    const url = `${base}/${file}`;
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) continue;
      const data = await response.arrayBuffer();
      if (!(await verifyOrtBytes(data, bytes, sha256))) continue;
      if (cache) {
        const stored = new Response(data, { headers: { "Content-Type": contentType } });
        await cache.put(ortWasmCacheKey(file), stored);
      }
      return data;
    } catch {
      /* جرّب المصدر التالي */
    }
  }
  return null;
}

/**
 * يستخدم نسخة WASM المضمَّنة داخل الحزمة (/offline/v1) إن وُجدت، بلا أي شبكة.
 * على الويب العادي لا توجد حزمة (assets فارغة) فيعود null ويُتبع مسار التنزيل.
 */
async function loadBundledWasm(): Promise<OrtWasmPaths | null> {
  try {
    const manifestRes = await fetch("/offline/v1/manifest.json", { cache: "no-store" });
    if (!manifestRes.ok) return null;
    const text = await manifestRes.text();
    if (!text.trimStart().startsWith("{")) return null;
    const manifest = JSON.parse(text) as {
      schema?: number;
      assetBase?: string;
      assets?: Array<{ path?: string; label?: string }>;
    };
    if (manifest.schema !== 1 || !Array.isArray(manifest.assets)) return null;
    const wasmAsset = manifest.assets.find((item) => item.label === "wasm");
    const loaderAsset = manifest.assets.find((item) => item.label === "wasm-loader");
    if (!wasmAsset?.path) return null;
    const base = typeof manifest.assetBase === "string" && manifest.assetBase ? manifest.assetBase : "/offline/v1/";
    const root = base.startsWith("/") ? base : `/${base}`;
    const url = (path: string) => `${root.replace(/\/?$/, "/")}${path.replace(/^\/+/, "")}`;
    const wasmRes = await fetch(url(wasmAsset.path), { cache: "no-store" });
    if (!wasmRes.ok) return null;
    const wasmBytes = await wasmRes.arrayBuffer();
    if (!(await verifyOrtBytes(wasmBytes, ORT_WASM_BYTES, ORT_WASM_SHA256))) return null;
    const paths: OrtWasmPaths = { wasm: objectUrl(wasmBytes, "application/wasm") };
    if (loaderAsset?.path) {
      try {
        const loaderRes = await fetch(url(loaderAsset.path), { cache: "no-store" });
        if (loaderRes.ok) {
          const loaderBytes = await loaderRes.arrayBuffer();
          if (await verifyOrtBytes(loaderBytes, ORT_LOADER_BYTES, ORT_LOADER_SHA256)) {
            paths.mjs = objectUrl(loaderBytes, "text/javascript");
          }
        }
      } catch {
        /* المحمّل اختياري */
      }
    }
    return paths;
  } catch {
    return null;
  }
}

/**
 * يجهّز مساري wasm و mjs لـonnxruntime-web.
 *
 * - يعيد روابط blob من نسخة محلية متحقَّقة بعد أول تنزيل.
 * - إذا تعذّر `mjs` لا يُفشل التشغيل: يعود ORT إلى محمّله المضمَّن.
 * - إذا تعذّر `wasm` يفشل بخطأ صريح؛ لا تنفيذ بلا تحقق.
 */
export async function resolveOrtWasmPaths(): Promise<OrtWasmPaths> {
  const bundled = await loadBundledWasm();
  if (bundled) return bundled;
  const cache = await openWasmCache();

  const [wasmBytes, loaderBytes] = await Promise.all([
    (async () => {
      const cached = await readCached(cache, ORT_WASM_FILE, ORT_WASM_BYTES, ORT_WASM_SHA256);
      if (cached) return cached;
      return downloadVerified(
        cache,
        ORT_WASM_FILE,
        ORT_WASM_BYTES,
        ORT_WASM_SHA256,
        "application/wasm",
      );
    })(),
    (async () => {
      const cached = await readCached(cache, ORT_LOADER_FILE, ORT_LOADER_BYTES, ORT_LOADER_SHA256);
      if (cached) return cached;
      return downloadVerified(
        cache,
        ORT_LOADER_FILE,
        ORT_LOADER_BYTES,
        ORT_LOADER_SHA256,
        "text/javascript; charset=utf-8",
      );
    })().catch(() => null),
  ]);

  if (!wasmBytes) {
    throw new Error(
      "تعذّر تحميل ملف ONNX WASM أو فشل التحقق من بصمته. تحقّق من الاتصال ثم أعد المحاولة.",
    );
  }

  const paths: OrtWasmPaths = { wasm: objectUrl(wasmBytes, "application/wasm") };
  if (loaderBytes) paths.mjs = objectUrl(loaderBytes, "text/javascript");
  return paths;
}

let resolution: Promise<OrtWasmPaths> | null = null;

/** نتيجة واحدة لكل تشغيل: ملفات 29.5 م.ب لا تُقرأ أو تُنزَّل مرتين. */
export function ensureOrtWasm(): Promise<OrtWasmPaths> {
  if (!resolution) {
    resolution = resolveOrtWasmPaths().catch((error) => {
      resolution = null;
      throw error;
    });
  }
  return resolution;
}

/** هل النسخة المحلية موجودة وسليمة؟ (بلا شبكة). */
export async function hasCachedOrtWasm(): Promise<boolean> {
  const cache = await openWasmCache();
  try {
    return Boolean(await readCached(cache, ORT_WASM_FILE, ORT_WASM_BYTES, ORT_WASM_SHA256));
  } catch {
    return false;
  }
}

/** يستخدمه الاختبار فقط. */
export function resetOrtWasmMemo(): void {
  resolution = null;
}
