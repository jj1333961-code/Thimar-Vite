/* worker: runs Tajweed v2 inference off the main thread. */
import {
  loadTajweedV2Engine,
  type TajweedV2Engine,
  type TajweedV2HearResult,
} from "../lib/tajweedV2/engine";

type HearRequest = {
  id: number;
  type: "hear";
  samples: Float32Array;
  sampleRate: number;
  riwaya?: "hafs" | "warsh";
};

type HearResponse =
  | { id: number; ok: true; result: TajweedV2HearResult }
  | { id: number; ok: false; error: string };

let enginePromise: Promise<TajweedV2Engine> | null = null;

function getEngine(): Promise<TajweedV2Engine> {
  if (!enginePromise) enginePromise = loadTajweedV2Engine();
  return enginePromise;
}

self.onmessage = async (event: MessageEvent<HearRequest>) => {
  const msg = event.data;
  if (!msg || msg.type !== "hear") return;
  try {
    const engine = await getEngine();
    const result = await engine.hear(msg.samples, msg.sampleRate, { riwaya: msg.riwaya ?? "hafs" });
    const response: HearResponse = { id: msg.id, ok: true, result };
    (self as unknown as { postMessage: (m: unknown, transfer?: Transferable[]) => void }).postMessage(response);
  } catch (error) {
    const response: HearResponse = {
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
    (self as unknown as { postMessage: (m: unknown) => void }).postMessage(response);
  }
};

export {};
