/* Whisper Quran ASR (Mustanad/whisper-base-ar-quran-onnx) — high-accuracy, runs in browser via transformers.js. */
export const WHISPER_QURAN_MODEL = "Mustanad/whisper-base-ar-quran-onnx";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, (v: { ok: boolean; text?: string; error?: string }) => void>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../workers/whisperWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent) => {
    const d = e.data as { id: number; ok: boolean; text?: string; error?: string };
    const cb = pending.get(d.id);
    if (cb) {
      pending.delete(d.id);
      cb(d);
    }
  };
  return worker;
}

export function loadWhisperQuran(): Promise<boolean> {
  return new Promise((resolve) => {
    const w = getWorker();
    const id = ++seq;
    pending.set(id, (v) => resolve(v.ok));
    w.postMessage({ id, type: "load" });
  });
}

export function transcribeWhisper(samples: Float32Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    const id = ++seq;
    pending.set(id, (v) => {
      if (v.ok) resolve(v.text ?? "");
      else reject(new Error(v.error ?? "transcribe failed"));
    });
    const buf = samples.slice().buffer;
    w.postMessage({ id, type: "transcribe", samples: new Float32Array(buf) }, [buf]);
  });
}

export function resetWhisperQuran(): void {
  if (worker) {
    try { worker.terminate(); } catch { /* ignore */ }
  }
  worker = null;
  pending.clear();
}