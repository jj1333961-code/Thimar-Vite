/* Web Worker for Whisper Quran ASR (Mustanad/whisper-base-ar-quran-onnx). */
import { pipeline, env } from "@huggingface/transformers";

let asr: any = null;
let loading = false;

self.onmessage = async (event: MessageEvent) => {
  const data = event.data as { id: number; type: string; samples?: Float32Array; sampleRate?: number };
  if (!data || typeof data.id !== "number") return;
  if (data.type === "load") {
    if (asr) {
      self.postMessage({ id: data.id, ok: true, ready: true });
      return;
    }
    if (loading) {
      self.postMessage({ id: data.id, ok: false, error: "loading" });
      return;
    }
    loading = true;
    try {
      env.allowLocalModels = false;
      asr = await pipeline("automatic-speech-recognition", "Mustanad/whisper-base-ar-quran-onnx", {
        dtype: "q8",
        device: "wasm",
      });
      loading = false;
      self.postMessage({ id: data.id, ok: true, ready: true });
    } catch (e) {
      loading = false;
      self.postMessage({ id: data.id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
    return;
  }
  if (data.type === "transcribe") {
    if (!asr) {
      self.postMessage({ id: data.id, ok: false, error: "not loaded" });
      return;
    }
    try {
      const audio = data.samples as Float32Array;
      const out = await asr(audio, { language: "ar", task: "transcribe" });
      const text = typeof out === "string" ? out : (out?.text ?? "");
      self.postMessage({ id: data.id, ok: true, text });
    } catch (e) {
      self.postMessage({ id: data.id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
    return;
  }
};