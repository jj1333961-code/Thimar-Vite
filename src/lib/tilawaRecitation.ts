/* محرك التعرف على speech للقرآن (Tilawa) — يعمل دون اتصال بملفات مضمَّنة داخل التطبيق. */

import { cacheStorage, createTilawa, prepareMicrophone } from "@tilawa/core/web";
import type { Tilawa, Microphone, LoadProgress } from "@tilawa/core/web";
import type { TilawaSession } from "@tilawa/core";
import {
  ensureOrtWasm,
  hasCachedOrtWasm,
  ortWasmBases,
  ORT_WASM_BYTES,
  ORT_WASM_FILE,
  ORT_WASM_SHA256,
} from "./ortWasm.ts";

export type TilawaStorage = {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
};

export type ExpectedFile = { key: string; bytes: number; sha256: string; label: string };

const EXPECTED_FILES: ExpectedFile[] = [
  { key: "spliced-clean-lite@1-int8/model.onnx", label: "lite", bytes: 24650054, sha256: "4974de78d3c35d2542e7a24d99b747e1160d6e31e366fb68492b74a789890f1b" },
  { key: "reference/ref-v2.json", label: "reference", bytes: 4749281, sha256: "f236384ea91e81ad554ba2777bc4073c3ff41e34120343a8a474571c577b7727" },
];

/*
 * ONNX WASM runtime: يُحمَّل من jsDelivr (مصدر مجاني) أو `/assets/wasm` (dev)،
 * ويُخزَّن في Cache Storage. الملف 29.5 م.ب أكبر من حد Cloudflare (25 م.ب)
 * فلا يُشحن داخل حزمة الموقع. التحميل والتحقق بالبصمة في src/lib/ortWasm.ts.
 */
const WASM_URL = `${ortWasmBases()[0]}/${ORT_WASM_FILE}`;
const WASM_BYTES = ORT_WASM_BYTES;
const WASM_SHA256 = ORT_WASM_SHA256;

/*
 * الحزمة دون اتصال: تُضاف إلى أصول تطبيق أندرويد وقت البناء (scripts/fetch-offline-assets.sh).
 * وجود manifest.json يعني أن النسخة المثبَّتة تحمل النماذج والمرجع وruntime داخل التطبيق،
 * وأن الجاهزية تُقاس على هذه الملفات نفسها بعد التحقق من الحجم والبصمة — لا على شبكة أو ذاكرة مؤقتة.
 */
export const OFFLINE_BUNDLE_MANIFEST = "/offline/v1/manifest.json";

/*
 * تجاوز اختياري لمستوى النموذج — للاختبار فقط، والافتراضي يبقى "auto" كما هو.
 * الطريقة: ?tilawaTier=lite|full في الرابط، أو localStorage["thimar.tilawa.tier"].
 * لا يُفعَّل Full تلقائيًا على جهاز ضعيف؛ من يكتب التجاوز يختاره صراحةً.
 */
export const TILAWA_TIER_OVERRIDE_KEY = "thimar.tilawa.tier";

export function readTilawaTierOverride(): "lite" | "full" | null {
  try {
    const fromUrl = new URLSearchParams(globalThis.location?.search ?? "").get("tilawaTier");
    const stored = globalThis.localStorage?.getItem(TILAWA_TIER_OVERRIDE_KEY) ?? null;
    const value = String(fromUrl ?? stored ?? "").trim().toLowerCase();
    return value === "lite" || value === "full" ? value : null;
  } catch {
    return null;
  }
}


export class OfflineAssetsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineAssetsError";
  }
}

type BundleAsset = { path: string; label: string; bytes: number; sha256: string };
type BundleManifest = { schema: number; assetBase: string; assets: BundleAsset[] };
type BundleCheck = { ok: boolean; checked: string[]; failed: string[]; message: string };

let bundlePromise: Promise<BundleManifest | null> | null = null;
let bundleCheckPromise: Promise<BundleCheck> | null = null;

function bundleUrl(base: string, path: string): string {
  const root = base.startsWith("/") ? base : `/${base}`;
  return `${root.replace(/\/?$/, "/")}${path.replace(/^\/+/, "")}`;
}

/** يقرأ بيان الحزمة المضمَّنة. يعيد null على الويب العادي أو عند غياب الحزمة. */
export function loadOfflineBundle(): Promise<BundleManifest | null> {
  if (!bundlePromise) {
    bundlePromise = (async () => {
      try {
        const res = await fetch(OFFLINE_BUNDLE_MANIFEST, { cache: "no-store" });
        if (!res.ok) return null;
        const text = await res.text();
        // على الويب العادي يعيد الخادم صفحة HTML (SPA fallback) بدل 404.
        if (!text.trimStart().startsWith("{")) return null;
        const parsed = JSON.parse(text) as BundleManifest;
        if (parsed?.schema !== 1 || typeof parsed.assetBase !== "string") return null;
        if (!Array.isArray(parsed.assets) || parsed.assets.length === 0) return null;
        const valid = parsed.assets.every(
          (asset) =>
            asset &&
            typeof asset.path === "string" &&
            asset.path.length > 0 &&
            typeof asset.sha256 === "string" &&
            asset.sha256.length === 64 &&
            Number.isFinite(asset.bytes) &&
            asset.bytes > 0,
        );
        return valid ? parsed : null;
      } catch {
        return null;
      }
    })().catch(() => null);
  }
  return bundlePromise;
}

/** يتحقق من كل ملف مضمَّن (الحجم والبصمة) مرة واحدة لكل تشغيل. */
export function verifyOfflineBundle(subtle?: SubtleCrypto | null): Promise<BundleCheck> {
  if (!bundleCheckPromise) {
    bundleCheckPromise = (async () => {
      const manifest = await loadOfflineBundle();
      const result: BundleCheck = { ok: false, checked: [], failed: [], message: "" };
      if (!manifest) {
        result.message = "لا توجد حزمة أصول مضمَّنة في هذه النسخة.";
        return result;
      }
      const resolvedSubtle = subtle === undefined ? (globalThis.crypto?.subtle ?? null) : subtle;
      if (!resolvedSubtle) {
        result.message = "التحقق من سلامة الملفات يحتاج WebCrypto، وهو غير متاح في هذا العرض.";
        return result;
      }
      for (const asset of manifest.assets) {
        const url = bundleUrl(manifest.assetBase, asset.path);
        try {
          const res = await fetch(url, { cache: "no-store" });
          if (!res.ok) {
            result.failed.push(asset.path);
            result.message = `ملف مضمَّن مفقود: ${asset.path} (HTTP ${res.status}). أعد تثبيت التطبيق.`;
            continue;
          }
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.length !== asset.bytes) {
            result.failed.push(asset.path);
            result.message = `حجم غير مطابق للملف المضمَّن ${asset.path}: ${bytes.length} بدل ${asset.bytes}.`;
            continue;
          }
          const digest = await sha256Hex(resolvedSubtle, bytes);
          if (digest !== asset.sha256) {
            result.failed.push(asset.path);
            result.message = `بصمة غير مطابقة للملف المضمَّن ${asset.path}. أعد تثبيت التطبيق.`;
            continue;
          }
          result.checked.push(asset.path);
        } catch (error) {
          result.failed.push(asset.path);
          result.message = `تعذّر قراءة الملف المضمَّن ${asset.path}: ${error instanceof Error ? error.message : String(error)}`;
        }
      }
      result.ok = result.failed.length === 0 && result.checked.length === manifest.assets.length;
      if (result.ok) result.message = "";
      return result;
    })().catch((error) => ({
      ok: false,
      checked: [],
      failed: [],
      message: error instanceof Error ? error.message : String(error),
    }));
  }
  return bundleCheckPromise;
}

export function resetOfflineBundleCheck(): void {
  bundleCheckPromise = null;
}

export type TilawaIntegrityReport = {
  checked: string[];
  removed: string[];
  unverified: string[];
  cryptoAvailable: boolean;
};

export type TilawaReadinessState =
  | "not_downloaded"
  | "downloading"
  | "verifying"
  | "ready"
  | "download_failed"
  | "integrity_failed"
  | "runtime_unsupported";

export type TilawaReadinessReport = {
  state: TilawaReadinessState;
  checked: string[];
  missing: string[];
  cryptoAvailable: boolean;
  wasmAvailable: boolean;
  /** مصدر الجاهزية: ملفات مضمَّنة داخل التطبيق أو ذاكرة التنزيل المؤقتة. */
  source?: "bundled" | "cache";
  /** رسالة عربية واضحة عند فشل التحقق. */
  message?: string;
};

export const REQUIRED_TILAWA_ASSETS: ExpectedFile[] = [
  ...EXPECTED_FILES,
  { key: WASM_URL, label: "wasm", bytes: WASM_BYTES, sha256: WASM_SHA256 },
];

async function sha256Hex(subtle: SubtleCrypto, bytes: Uint8Array): Promise<string> {
  if (!subtle) {
    throw new Error("Tilawa integrity verification requires crypto.subtle, which is unavailable.");
  }
  const digest = new Uint8Array(await subtle.digest("SHA-256", bytes as unknown as ArrayBuffer));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyTilawaCache(
  storage?: TilawaStorage,
  subtle?: SubtleCrypto | null,
  expectedFiles: ExpectedFile[] = EXPECTED_FILES,
): Promise<TilawaIntegrityReport> {
  const resolvedSubtle = subtle === undefined ? (globalThis.crypto?.subtle ?? null) : subtle;
  if (!resolvedSubtle) {
    throw new Error("Tilawa integrity verification requires crypto.subtle, which is unavailable.");
  }
  const resolvedStorage: TilawaStorage = storage ?? (cacheStorage() as unknown as TilawaStorage);
  const report: TilawaIntegrityReport = {
    checked: [],
    removed: [],
    unverified: [],
    cryptoAvailable: true,
  };
  const keys = await resolvedStorage.keys();
  for (const expected of expectedFiles) {
    if (!keys.includes(expected.key)) continue;
    const bytes = await resolvedStorage.get(expected.key);
    if (!bytes) continue;
    if (bytes.length !== expected.bytes) {
      await resolvedStorage.delete(expected.key);
      report.removed.push(expected.key);
      continue;
    }
    const digest = await sha256Hex(resolvedSubtle, bytes);
    if (digest !== expected.sha256) {
      await resolvedStorage.delete(expected.key);
      report.removed.push(expected.key);
      continue;
    }
    report.checked.push(expected.key);
  }
  return report;
}

/**
 * يجلب ملف WASM من jsDelivr (أو `/assets/wasm` في dev)، يتحقق من حجمه وبصمته،
 * ويحفظه في Cache Storage ليعمل دون إنترنت. التنزيل يحدث مرة واحدة.
 */
async function prepareOrtWasm(): Promise<{ wasm: string; mjs?: string }> {
  return ensureOrtWasm();
}

export async function checkTilawaReadiness(subtle?: SubtleCrypto | null): Promise<TilawaReadinessReport> {
  const resolvedSubtle = subtle === undefined ? (globalThis.crypto?.subtle ?? null) : subtle;
  const report: TilawaReadinessReport = {
    state: "not_downloaded",
    checked: [],
    missing: [],
    cryptoAvailable: !!resolvedSubtle,
    wasmAvailable: false,
  };
  const bundle = await loadOfflineBundle();
  if (bundle) {
    report.source = "bundled";
    if (!resolvedSubtle) {
      report.state = "runtime_unsupported";
      report.message = "التحقق من سلامة الملفات يحتاج WebCrypto، وهو غير متاح في هذا العرض.";
      return report;
    }
    const check = await verifyOfflineBundle(resolvedSubtle);
    report.checked = check.checked;
    report.missing = check.failed;
    report.wasmAvailable = check.checked.some((path) => path.endsWith(".wasm"));
    report.state = check.ok ? "ready" : "integrity_failed";
    if (!check.ok) report.message = check.message;
    return report;
  }
  report.source = "cache";
  if (!resolvedSubtle) {
    report.state = "runtime_unsupported";
    return report;
  }
  // Check cached Tilawa models via verifyTilawaCache (does not throw).
  let storageReport: TilawaIntegrityReport | null = null;
  try {
    storageReport = await verifyTilawaCache(undefined, resolvedSubtle, EXPECTED_FILES);
  } catch {
    storageReport = null;
  }
  const checkedModels = storageReport?.checked ?? [];
  for (const expected of EXPECTED_FILES) {
    if (checkedModels.includes(expected.key)) report.checked.push(expected.key);
    else report.missing.push(expected.key);
  }
  // حالة WASM: من النسخة المحلية المتحقَّقة فقط، بلا تنزيل 29.5 م.ب لمجرد الفحص.
  try {
    if (await hasCachedOrtWasm()) {
      report.wasmAvailable = true;
      report.checked.push(WASM_URL);
    } else {
      report.missing.push(WASM_URL);
    }
  } catch {
    report.missing.push(WASM_URL);
  }
  if (report.state === "integrity_failed") return report;
  if (report.missing.length === 0) report.state = "ready";
  else report.state = "not_downloaded";
  return report;
}

let cached: Promise<Tilawa> | null = null;

export type TilawaPreloadState = "idle" | "loading" | "ready" | "error";

export type TilawaPreloadSnapshot = {
  state: TilawaPreloadState;
  /** هل المحرك يُقرأ من حزمة مضمَّنة داخل التطبيق؟ null قبل التحقق. */
  bundled: boolean | null;
  tier: "lite" | "full" | null;
  progress: number;
  stage: string;
  message: string;
  startedAt: number | null;
  readyAt: number | null;
  durationMs: number | null;
};

let preloadSnapshot: TilawaPreloadSnapshot = {
  state: "idle",
  bundled: null,
  tier: null,
  progress: 0,
  stage: "",
  message: "",
  startedAt: null,
  readyAt: null,
  durationMs: null,
};

const preloadSubscribers = new Set<(snapshot: TilawaPreloadSnapshot) => void>();
let preloadPromise: Promise<Tilawa | null> | null = null;

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function publishPreload(patch: Partial<TilawaPreloadSnapshot>): void {
  preloadSnapshot = { ...preloadSnapshot, ...patch };
  for (const listener of preloadSubscribers) {
    try {
      listener(preloadSnapshot);
    } catch {
      /* مستمع تالف لا يعطّل التجهيز. */
    }
  }
}

/** حالة تجهيز المحرك المحلي للمكوّنات التي تعرض جاهز/جارٍ/خطأ. */
export function getTilawaPreloadSnapshot(): TilawaPreloadSnapshot {
  return preloadSnapshot;
}

export function subscribeTilawaPreload(listener: (snapshot: TilawaPreloadSnapshot) => void): () => void {
  preloadSubscribers.add(listener);
  return () => {
    preloadSubscribers.delete(listener);
  };
}

/**
 * يجهّز المحرك مرة واحدة ويعيد استخدام نفس الوعد والجلسة. لا يبدأ أي شبكة:
 * إن لم توجد حزمة مضمَّنة يبقى المحرك على المسار الكسول القديم (loadTilawa).
 */
export function preloadTilawa(): Promise<Tilawa | null> {
  if (preloadPromise) return preloadPromise;
  const startedAt = nowMs();
  const tier = readTilawaTierOverride() ?? "lite";
  publishPreload({
    state: "loading",
    tier,
    progress: 0,
    stage: "",
    message: "",
    startedAt,
    readyAt: null,
    durationMs: null,
  });
  preloadPromise = (async () => {
    const bundle = await loadOfflineBundle();
    publishPreload({ bundled: Boolean(bundle) });
    /*
     * على الويب أيضًا نجهّز المحرك تلقائيًا: يُنزَّل النموذج وruntime مرة واحدة
     * ويُخزَّن في Cache Storage، فيبدأ التسميع فورًا لاحقًا ويعمل دون إنترنت.
     */
    const tilawa = await loadTilawa((p) => {
      publishPreload({
        progress: Number.isFinite(p.fraction) ? Math.max(0, Math.min(1, p.fraction)) : 0,
        stage: p.stage,
      });
    });
    publishPreload({
      state: "ready",
      bundled: Boolean(bundle),
      tier: ((tilawa.model?.tier ?? tier) as "lite" | "full"),
      progress: 1,
      readyAt: nowMs(),
      durationMs: nowMs() - startedAt,
      message: "",
    });
    return tilawa;
  })().catch((error) => {
    preloadPromise = null;
    publishPreload({
      state: "error",
      message: error instanceof Error ? error.message : String(error),
      durationMs: nowMs() - startedAt,
    });
    throw error instanceof Error ? error : new Error(String(error));
  });
  return preloadPromise;
}

/** إعادة محاولة محلية فقط بعد خطأ: تعيد قراءة الحزمة المضمَّنة دون أي تنزيل. */
export function retryTilawaPreload(): Promise<Tilawa | null> {
  if (preloadPromise) return preloadPromise;
  resetOfflineBundleCheck();
  resetTilawaCache();
  return preloadTilawa();
}

/** يبدأ التجهيز التلقائي بعد أول رسم للواجهة دون حجب الإقلاع. */
export function scheduleTilawaPreload(): void {
  if (typeof window === "undefined") return;
  const start = () => {
    void preloadTilawa().catch(() => undefined);
  };
  const idle = (
    window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }
  ).requestIdleCallback;
  if (typeof idle === "function") idle(start, { timeout: 2000 });
  else window.setTimeout(start, 0);
}

/*
 * يقرأ ملفًا مضمَّنًا من داخل التطبيق مرة واحدة فقط: يتحقق من الحجم والبصمة أثناء
 * القراءة (بلا قراءة ثانية لاحقًا)، ويبلّغ عن التقدم بالبايتات.
 */
async function fetchVerifiedBundleAsset(
  manifest: BundleManifest,
  asset: BundleAsset,
  subtle: SubtleCrypto,
  onBytes?: (bytes: number) => void,
): Promise<Uint8Array> {
  const url = bundleUrl(manifest.assetBase, asset.path);
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store" });
  } catch {
    throw new OfflineAssetsError(`تعذّر قراءة الملف المضمَّن ${asset.path}. أعد تثبيت التطبيق.`);
  }
  if (!res.ok) {
    throw new OfflineAssetsError(`ملف مضمَّن مفقود: ${asset.path} (HTTP ${res.status}). أعد تثبيت التطبيق.`);
  }
  let bytes: Uint8Array;
  if (res.body) {
    const reader = res.body.getReader();
    const out = new Uint8Array(asset.bytes);
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.length) continue;
      if (received + value.length > asset.bytes) {
        throw new OfflineAssetsError(`حجم غير مطابق للملف المضمَّن ${asset.path}. أعد تثبيت التطبيق.`);
      }
      out.set(value, received);
      received += value.length;
      onBytes?.(received);
    }
    if (received !== asset.bytes) {
      throw new OfflineAssetsError(`حجم غير مطابق للملف المضمَّن ${asset.path}: ${received} بدل ${asset.bytes}.`);
    }
    bytes = out;
  } else {
    const raw = new Uint8Array(await res.arrayBuffer());
    if (raw.length !== asset.bytes) {
      throw new OfflineAssetsError(`حجم غير مطابق للملف المضمَّن ${asset.path}: ${raw.length} بدل ${asset.bytes}.`);
    }
    bytes = raw;
    onBytes?.(raw.length);
  }
  const digest = await sha256Hex(subtle, bytes);
  if (digest !== asset.sha256) {
    throw new OfflineAssetsError(`بصمة غير مطابقة للملف المضمَّن ${asset.path}. أعد تثبيت التطبيق.`);
  }
  return bytes;
}

/**
 * نسخة أندرويد المضمَّنة: نقرأ النموذج والمرجع وملفات ORT مرة واحدة فقط بالتوازي،
 * ونتحقق منها، ثم نمرّر البايتات الجاهزة إلى محرك Tilawa حتى لا تُقرأ أو تُهشَّر
 * مرة ثانية. كانت القراءة المزدوجة لكل الملفات (١١٠ م.ب) تجعل التجهيز يستغرق
 * دقائق على الهاتف فيبدو كأنه متوقف.
 */
async function loadBundledTilawa(
  bundle: BundleManifest,
  subtle: SubtleCrypto,
  onProgress?: (p: LoadProgress) => void,
): Promise<Tilawa> {
  const hasFull = bundle.assets.some((asset) => asset.label === "full");
  const requestedTier = readTilawaTierOverride() ?? "lite";
  const tier: "lite" | "full" = requestedTier === "full" && hasFull ? "full" : "lite";
  const modelAsset = bundle.assets.find((asset) => asset.label === tier);
  const referenceAsset = bundle.assets.find((asset) => asset.label === "reference");
  const wasmAsset = bundle.assets.find((asset) => asset.label === "wasm");
  const loaderAsset = bundle.assets.find((asset) => asset.label === "wasm-loader");
  if (!modelAsset || !referenceAsset || !wasmAsset) {
    const missing = !modelAsset ? "lite" : !referenceAsset ? "reference" : "wasm";
    throw new OfflineAssetsError(`ملف مضمَّن مفقود: ${missing}. أعد تثبيت التطبيق.`);
  }
  const assets: BundleAsset[] = loaderAsset
    ? [modelAsset, referenceAsset, wasmAsset, loaderAsset]
    : [modelAsset, referenceAsset, wasmAsset];
  const grandTotal = Math.max(1, assets.reduce((sum, asset) => sum + asset.bytes, 0));
  const loadedByPath = new Map<string, number>();
  const report = (fraction: number, stage = "model") => {
    if (!onProgress) return;
    const clamped = Math.max(0.02, Math.min(1, fraction));
    onProgress({
      stage,
      loaded: Math.round(clamped * grandTotal),
      total: grandTotal,
      fraction: clamped,
      fromCache: true,
    } as unknown as LoadProgress);
  };
  const onBytes = (asset: BundleAsset) => (bytes: number) => {
    loadedByPath.set(asset.path, bytes);
    let sum = 0;
    for (const item of assets) sum += loadedByPath.get(item.path) ?? 0;
    report(0.03 + 0.5 * Math.min(1, sum / grandTotal));
  };
  report(0.03);
  const [modelBytes, referenceBytes, wasmBytes, loaderBytes] = await Promise.all([
    fetchVerifiedBundleAsset(bundle, modelAsset, subtle, onBytes(modelAsset)),
    fetchVerifiedBundleAsset(bundle, referenceAsset, subtle, onBytes(referenceAsset)),
    fetchVerifiedBundleAsset(bundle, wasmAsset, subtle, onBytes(wasmAsset)),
    loaderAsset ? fetchVerifiedBundleAsset(bundle, loaderAsset, subtle, onBytes(loaderAsset)) : Promise.resolve(null),
  ]);
  report(0.55);

  const wasmPaths: { wasm: string; mjs?: string } = {
    wasm: URL.createObjectURL(new Blob([wasmBytes as unknown as BlobPart], { type: "application/wasm" })),
  };
  if (loaderBytes) {
    wasmPaths.mjs = URL.createObjectURL(new Blob([loaderBytes as unknown as BlobPart], { type: "text/javascript" }));
  }

  /* مفاتيح تطابق سجل نماذج Tilawa: modelKey لـ fetchModel، ومسار المرجع لـ fetchReference. */
  const modelKey = `${tier === "full" ? "spliced-clean" : "spliced-clean-lite"}@1-int8/model.onnx`;
  const referenceKey = "reference/ref-v2.json";
  const prefetchedStorage: TilawaStorage = {
    get: async (key) => {
      if (key === modelKey) return modelBytes;
      if (key === referenceKey) return referenceBytes;
      return null;
    },
    put: async () => {},
    delete: async () => {},
    keys: async () => [modelKey, referenceKey],
  };

  report(0.58, "warmup");
  const tilawa = await createTilawa({
    tier,
    assetBase: bundle.assetBase,
    wasmPaths: wasmPaths as unknown as string,
    storage: prefetchedStorage,
    onProgress: (p) => {
      let fraction = 0.62;
      if (p.stage === "warmup") {
        fraction = Number.isFinite(p.fraction) && p.fraction >= 0.999 ? 0.99 : 0.66;
      }
      report(fraction, "warmup");
    },
  });
  report(1, "warmup");
  return tilawa;
}

export function loadTilawa(onProgress?: (p: LoadProgress) => void): Promise<Tilawa> {
  if (!cached) {
    cached = (async () => {
      const subtle = globalThis.crypto?.subtle ?? null;
      const bundle = await loadOfflineBundle();
      if (bundle) {
        /* نسخة أندرويد المضمَّنة: لا شبكة ولا تنزيل. فشل التحقق = خطأ ظاهر بلا بديل سحابي. */
        if (!subtle) {
          throw new OfflineAssetsError("التحقق من سلامة ملفات المحرك يحتاج WebCrypto، وهو غير متاح في هذا العرض.");
        }
        return loadBundledTilawa(bundle, subtle, onProgress);
      }
      await verifyTilawaCache();
      if (!subtle) {
        throw new Error("Tilawa integrity verification requires crypto.subtle, which is unavailable.");
      }
      const wasmPaths = await prepareOrtWasm();
      return createTilawa({
        tier: "auto",
        wasmPaths: wasmPaths as unknown as string,
        onProgress: (p) => {
          onProgress?.(p);
        },
      });
    })().catch((error) => {
      cached = null;
      throw error instanceof Error ? error : new Error(String(error));
    });
  } else if (onProgress) {
    onProgress({ stage: "done", loaded: 1, total: 1, fraction: 1, fromCache: true } as unknown as LoadProgress);
  }
  return cached;
}

export function resetTilawaCache(): void {
  cached = null;
  preloadPromise = null;
}

export { prepareMicrophone };
export type { Tilawa, TilawaSession, Microphone, LoadProgress };