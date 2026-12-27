/*
 * HisnLabs Tajweed v2 — نموذج أولي (prototype / reference only).
 *
 * نموذج Apache-2.0 (Hisnlabs/tajweed-v2) يحوّل التلاوة إلى نص صوتي
 * (Quran phonetic script) مع زمن واحتمال لكل رمز. لا يحل محل المحرك
 * الحالي للتسميع، ولا يُستخدم لاعتماد القارئ.
 *
 * النموذج (int8 ONNX، 23 م.ب) يُنزَّل مرة واحدة من Hugging Face عند
 * أول تشغيل للنموذج الأولي، ويُتحقق من حجمه وبصمته، ويُحفظ في
 * Cache Storage. Wasm الخاص بـ ONNX Runtime هو نفسه المستخدم في
 * بقية التطبيق (ensureOrtWasm).
 */

import { ensureOrtWasm } from "../ortWasm.ts";
import {
  TAJWEED_LEAD_SECONDS,
  decodeTajweedCtc,
  type HeardSymbol,
  type HeardScript,
  type TajweedRiwaya,
} from "./phonemes.ts";
import {
  TAJWEED_SAMPLE_RATE,
  tajweedMelFrameCount,
  whisperLogMel80,
} from "./mel.ts";

export const TAJWEED_V2_REVISION = "b3b0503d32b4d9a8a0447880b4564fd3e9d69c15";
export const TAJWEED_V2_MODEL_BYTES = 23_173_931;
export const TAJWEED_V2_MODEL_SHA256 = "79cca1a2fc7ef81e325a3071a5f26cfec69203ef2c63177549065cdc1022c373";
export const TAJWEED_V2_MODEL_URL =
  `https://huggingface.co/Hisnlabs/tajweed-v2/resolve/${TAJWEED_V2_REVISION}/onnx/model-int8.onnx`;

const CACHE_NAME = "thimar-tajweed-v2-prototype";
const CACHE_KEY = "https://tajweed-v2-model.thimar.invalid/model-int8.onnx";
/** حجم القطعة الواحدة عند تنزيل النموذج (1 م.ب) — يُنزَّل على أجزاء لا دفعة واحدة. */
const CHUNK_BYTES = 1024 * 1024;
const PART_KEY_PREFIX = "https://tajweed-v2-model.thimar.invalid/part/";

function partKey(index: number): string {
  return `${PART_KEY_PREFIX}${index}`;
}

async function clearParts(cache: Cache | null): Promise<void> {
  if (!cache) return;
  try {
    const count = Math.ceil(TAJWEED_V2_MODEL_BYTES / CHUNK_BYTES);
    for (let index = 0; index < count; index += 1) await cache.delete(partKey(index));
  } catch {
    /* تجاهل فشل المخزن */
  }
}

export type TajweedV2Snapshot = {
  state: "idle" | "downloading" | "loading" | "ready" | "error";
  message: string;
  /** تقدّم التنزيل 0..1 (null إن لم يكن معروفًا). */
  progress: number | null;
};

let snapshot: TajweedV2Snapshot = { state: "idle", message: "", progress: null };
const listeners = new Set<(value: TajweedV2Snapshot) => void>();

function publish(patch: Partial<TajweedV2Snapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      /* مستمع معطوب لا يوقف المحرك */
    }
  }
}

export function getTajweedV2Snapshot(): TajweedV2Snapshot {
  return snapshot;
}

export function subscribeTajweedV2(listener: (value: TajweedV2Snapshot) => void): () => void {
  listeners.add(listener);
  listener(snapshot);
  return () => {
    listeners.delete(listener);
  };
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function matchesExpected(bytes: ArrayBuffer): Promise<boolean> {
  if (bytes.byteLength !== TAJWEED_V2_MODEL_BYTES) return false;
  const digest = await sha256Hex(bytes);
  return digest === null ? true : digest === TAJWEED_V2_MODEL_SHA256;
}

async function openCache(): Promise<Cache | null> {
  try {
    if (typeof caches === "undefined") return null;
    return await caches.open(CACHE_NAME);
  } catch {
    return null;
  }
}

/**
 * ينزّل النموذج على أجزاء متتالية (Range) لا دفعة واحدة، ويحفظ كل جزء في
 * Cache Storage؛ فإن انقطع التنزيل استأنف من الأجزاء المحفوظة. إن لم يدعم
 * الخادم التجزئة يرجع إلى تنزيل الملف كاملًا.
 */
async function downloadModel(url: string, onProgress?: (ratio: number | null) => void): Promise<ArrayBuffer> {
  const total = TAJWEED_V2_MODEL_BYTES;
  const cache = await openCache();
  const partCount = Math.ceil(total / CHUNK_BYTES);
  const parts: Uint8Array[] = [];
  let received = 0;

  for (let index = 0; index < partCount; index += 1) {
    const start = index * CHUNK_BYTES;
    const end = Math.min(total, start + CHUNK_BYTES) - 1;
    const size = end - start + 1;
    let chunk: Uint8Array | null = null;

    if (cache) {
      try {
        const hit = await cache.match(partKey(index));
        if (hit) {
          const cached = new Uint8Array(await hit.arrayBuffer());
          if (cached.length === size) chunk = cached;
          else await cache.delete(partKey(index));
        }
      } catch {
        /* تجاهل فشل المخزن */
      }
    }

    if (!chunk) {
      let lastError: unknown = new Error("تعذّر تنزيل نموذج Tajweed v2.");
      for (let attempt = 0; attempt < 2 && !chunk; attempt += 1) {
        try {
          const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, cache: "no-store" });
          if (response.status === 206) {
            const buffer = new Uint8Array(await response.arrayBuffer());
            if (buffer.length !== size) throw new Error("جزء نموذج Tajweed v2 غير مكتمل.");
            chunk = buffer;
          } else if (response.ok) {
            // الخادم لا يدعم التنزيل على أجزاء: ننزّل الملف كاملًا.
            const full = new Uint8Array(await response.arrayBuffer());
            onProgress?.(1);
            return full.buffer;
          } else {
            throw new Error(`تعذّر تنزيل نموذج Tajweed v2 (HTTP ${response.status}).`);
          }
        } catch (error) {
          lastError = error;
        }
      }
      if (!chunk) throw lastError instanceof Error ? lastError : new Error(String(lastError));
      if (cache) {
        try {
          await cache.put(partKey(index), new Response(chunk as unknown as BodyInit));
        } catch {
          /* التخزين ممتلئ أو غير متاح — نكمل بالذاكرة */
        }
      }
    }

    parts.push(chunk);
    received += chunk.length;
    onProgress?.(Math.min(1, received / total));
  }

  const merged = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    merged.set(part, at);
    at += part.length;
  }
  return merged.buffer;
}

/**
 * نسخة الهاتف (أندرويد): ملف النموذج يأتي مضمَّنًا مع النسخة الجديدة في
 * `/offline/v1/manifest.json`، فلا يُنزَّل شيء على الهاتف. إن لم يكن مضمَّنًا
 * يعود null فيُتبع مسار المتصفح (التنزيل المحلي على أجزاء).
 */
async function loadBundledModel(): Promise<ArrayBuffer | null> {
  try {
    const native = (globalThis as unknown as { ThimarNative?: unknown }).ThimarNative;
    if (!native) return null;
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
    const asset = manifest.assets.find(
      (item) => item.label === "tajweed-v2-model" || /tajweed.*model-int8\.onnx$/.test(item.path ?? ""),
    );
    if (!asset?.path) return null;
    const base = typeof manifest.assetBase === "string" && manifest.assetBase ? manifest.assetBase : "/offline/v1/";
    const root = base.startsWith("/") ? base : `/${base}`;
    const url = `${root.replace(/\/?$/, "/")}${asset.path.replace(/^\/+/, "")}`;
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength !== TAJWEED_V2_MODEL_BYTES) return null;
    const digest = await sha256Hex(buffer);
    if (digest !== null && digest !== TAJWEED_V2_MODEL_SHA256) return null;
    return buffer;
  } catch {
    return null;
  }
}

let modelPromise: Promise<ArrayBuffer> | null = null;

/** يعيد بايتات النموذج بعد التحقق من الحجم والبصمة (مع تخزين محلي على أجزاء). */
export function loadTajweedV2ModelBytes(options: { modelUrl?: string; onProgress?: (ratio: number | null) => void } = {}): Promise<ArrayBuffer> {
  if (modelPromise) return modelPromise;
  const url = options.modelUrl || TAJWEED_V2_MODEL_URL;
  publish({ state: "downloading", message: "جارٍ تنزيل نموذج Tajweed v2 (23 م.ب) على أجزاء…", progress: 0 });
  modelPromise = (async () => {
    const bundled = await loadBundledModel();
    if (bundled) {
      publish({ state: "loading", message: "النموذج مضمَّن مع نسخة الهاتف.", progress: 1 });
      options.onProgress?.(1);
      return bundled;
    }
    const cache = await openCache();
    if (cache) {
      try {
        const hit = await cache.match(CACHE_KEY);
        if (hit) {
          const cached = await hit.arrayBuffer();
          if (await matchesExpected(cached)) {
            await clearParts(cache);
            publish({ state: "loading", message: "النموذج محفوظ محليًا.", progress: 1 });
            return cached;
          }
          await cache.delete(CACHE_KEY);
        }
      } catch {
        /* تجاهل فشل المخزن */
      }
    }
    const data = await downloadModel(url, (ratio) => {
      publish({ state: "downloading", message: "جارٍ تنزيل نموذج Tajweed v2 (23 م.ب) على أجزاء…", progress: ratio });
      options.onProgress?.(ratio);
    });
    if (!(await matchesExpected(data))) {
      throw new Error("ملف نموذج Tajweed v2 لا يطابق الحجم أو البصمة المتوقعة.");
    }
    if (cache) {
      try {
        await cache.put(CACHE_KEY, new Response(data.slice(0), { headers: { "Content-Type": "application/octet-stream" } }));
        await clearParts(cache);
      } catch {
        /* التخزين غير متاح — نكمل بالذاكرة */
      }
    }
    publish({ state: "loading", message: "جارٍ تجهيز النموذج…", progress: 1 });
    return data;
  })().catch((error) => {
    modelPromise = null;
    publish({ state: "error", message: error instanceof Error ? error.message : String(error), progress: null });
    throw error instanceof Error ? error : new Error(String(error));
  });
  return modelPromise;
}

/** يعيد العيّنات إلى 16 kHz بخطّية بسيطة (مدخل النموذج 16 kHz أحادي). */
export function resampleTo16k(samples: Float32Array, sampleRate: number): Float32Array {
  const rate = Math.round(sampleRate);
  if (!Number.isFinite(rate) || rate <= 0 || rate === TAJWEED_SAMPLE_RATE) return samples;
  const ratio = TAJWEED_SAMPLE_RATE / rate;
  const outLength = Math.max(1, Math.round(samples.length * ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const source = i / ratio;
    const low = Math.floor(source);
    const high = Math.min(samples.length - 1, low + 1);
    const frac = source - low;
    out[i] = samples[Math.min(samples.length - 1, low)] * (1 - frac) + samples[high] * frac;
  }
  return out;
}

export type TajweedV2HearResult = {
  riwaya: TajweedRiwaya;
  script: string;
  symbols: HeardSymbol[];
  endTimeMs: number;
  durationMs: number;
  melFrames: number;
  inferenceMs: number;
  modelBytes: number;
};

export type TajweedV2Engine = {
  modelBytes: number;
  initializeMs: number;
  hear(
    samples: Float32Array,
    sampleRate?: number,
    options?: { riwaya?: TajweedRiwaya },
  ): Promise<TajweedV2HearResult>;
  dispose(): Promise<void>;
};

export type TajweedV2EngineOptions = {
  numThreads?: number;
  wasmPaths?: { wasm: string; mjs?: string } | string;
  modelUrl?: string;
};

/** ينشئ محركًا من بايتات النموذج (مكشوف للاختبار). */
export async function createTajweedV2Engine(
  modelBytes: ArrayBuffer,
  options: TajweedV2EngineOptions = {},
): Promise<TajweedV2Engine> {
  const startedAt = performance.now();
  const ort = await import("onnxruntime-web");
  ort.env.wasm.numThreads = options.numThreads ?? 1;
  ort.env.wasm.simd = true;
  if (options.wasmPaths) {
    (ort.env.wasm as unknown as { wasmPaths: unknown }).wasmPaths = options.wasmPaths;
  }
  const session = await ort.InferenceSession.create(new Uint8Array(modelBytes), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all",
  });
  const initializeMs = performance.now() - startedAt;
  let disposed = false;

  return {
    modelBytes: modelBytes.byteLength,
    initializeMs,
    async dispose() {
      if (disposed) return;
      disposed = true;
      await session.release();
    },
    async hear(samples, sampleRate = TAJWEED_SAMPLE_RATE, hearOptions = {}) {
      if (disposed) throw new Error("جلسة Tajweed v2 مغلقة.");
      const riwaya: TajweedRiwaya = hearOptions.riwaya === "warsh" ? "warsh" : "hafs";
      const inferenceStart = performance.now();
      const wave = resampleTo16k(samples, sampleRate);
      const { data, frames } = whisperLogMel80(wave);
      if (frames === 0) {
        return {
          riwaya,
          script: "",
          symbols: [],
          endTimeMs: 0,
          durationMs: (wave.length / TAJWEED_SAMPLE_RATE) * 1000,
          melFrames: 0,
          inferenceMs: 0,
          modelBytes: modelBytes.byteLength,
        };
      }
      const riwayaIndex = riwaya === "warsh" ? 1 : 0;
      // النموذج يتوقع [batch, 80, frames]؛ نفحص [frames, 80] إلى ترتيب القنوات أولًا.
      const melInput = new Float32Array(80 * frames);
      for (let t = 0; t < frames; t += 1) {
        const row = t * 80;
        for (let m = 0; m < 80; m += 1) {
          melInput[m * frames + t] = data[row + m];
        }
      }
      const outputs = await session.run({
        mel: new ort.Tensor("float32", melInput, [1, 80, frames]),
        riwaya: new ort.Tensor("int64", BigInt64Array.from([BigInt(riwayaIndex)]), [1]),
      });
      const output = outputs.logprobs ?? Object.values(outputs)[0];
      const logProbs = output.data as Float32Array;
      const dims = output.dims as readonly number[];
      const outFrames = dims[1];
      const classes = dims[2];
      // خطوة الزمن كما في inference.py: طول الصوت المبطّن / عدد إطارات المخرج.
      const paddedSeconds = (wave.length + Math.round(2 * TAJWEED_LEAD_SECONDS * TAJWEED_SAMPLE_RATE)) / TAJWEED_SAMPLE_RATE;
      const stepSeconds = paddedSeconds / outFrames;
      const decoded: HeardScript = decodeTajweedCtc(logProbs, outFrames, classes, stepSeconds);
      return {
        riwaya,
        script: decoded.script,
        symbols: decoded.symbols,
        endTimeMs: decoded.endTimeMs,
        durationMs: (wave.length / TAJWEED_SAMPLE_RATE) * 1000,
        melFrames: frames,
        inferenceMs: performance.now() - inferenceStart,
        modelBytes: modelBytes.byteLength,
      };
    },
  };
}

let engine: TajweedV2Engine | null = null;
let enginePromise: Promise<TajweedV2Engine> | null = null;

/** يحمّل النموذج مرة واحدة ويعيد الجلسة نفسها بعدها. */
export function loadTajweedV2Engine(options: TajweedV2EngineOptions = {}): Promise<TajweedV2Engine> {
  if (engine) return Promise.resolve(engine);
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    const modelBytes = await loadTajweedV2ModelBytes({ modelUrl: options.modelUrl });
    let wasmPaths = options.wasmPaths;
    if (!wasmPaths) {
      try {
        wasmPaths = await ensureOrtWasm();
      } catch {
        // إن لم يتوفر wasm الخارجي، يجرّب ORT مساره المضمّن.
      }
    }
    const created = await createTajweedV2Engine(modelBytes, { ...options, wasmPaths });
    engine = created;
    publish({ state: "ready", message: "النموذج جاهز.", progress: 1 });
    return created;
  })().catch((error) => {
    enginePromise = null;
    engine = null;
    publish({ state: "error", message: error instanceof Error ? error.message : String(error), progress: null });
    throw error instanceof Error ? error : new Error(String(error));
  });
  return enginePromise;
}

export function resetTajweedV2(): void {
  const current = engine;
  engine = null;
  enginePromise = null;
  modelPromise = null;
  publish({ state: "idle", message: "", progress: null });
  if (current) void current.dispose().catch(() => undefined);
}

export { tajweedMelFrameCount };
