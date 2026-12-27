/*
 * Gemini Live (صوت) — طبقة محادثة/تشجيع/شرح، منفصلة عن تصحيح التلاوة (Tilawa/Quran ASR).
 * لا تُستخدم لإصدار حكم على صحة التلاوة. المفتاح يبقى على الخادم (proxy).
 */

export type GeminiLiveCallbacks = {
  onOpen?: () => void;
  onClose?: (reason?: string) => void;
  onError?: (message: string) => void;
  onText?: (text: string) => void;
  onAudio?: (pcm16: Int16Array, sampleRate: number) => void;
  onTurnComplete?: () => void;
};

export type GeminiLiveOptions = {
  systemInstruction?: string;
  voiceName?: string;
  model?: string;
};

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export class GeminiLiveSession {
  private ws: WebSocket | null = null;
  private readonly callbacks: GeminiLiveCallbacks;
  private readonly options: GeminiLiveOptions;
  private opened = false;

  constructor(callbacks: GeminiLiveCallbacks, options: GeminiLiveOptions = {}) {
    this.callbacks = callbacks;
    this.options = options;
  }

  async start(): Promise<void> {
    if (this.ws) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const host = window.location.host;
    const url = `${protocol}//${host}/api/gemini/live`;
    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";
    await new Promise<void>((resolve, reject) => {
      const ws = this.ws!;
      const onOpen = () => {
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        const setup = {
          setup: {
            model: this.options.model || "models/gemini-2.5-flash-native-audio-preview-12-2025",
            generationConfig: {
              responseModalities: ["AUDIO", "TEXT"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.options.voiceName || "Aoede" } } },
            },
            systemInstruction: this.options.systemInstruction
              ? { parts: [{ text: this.options.systemInstruction }] }
              : undefined,
          },
        };
        ws.send(JSON.stringify(setup));
        resolve();
      };
      const onError = () => {
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        reject(new Error("تعذّر الاتصال بـ Gemini Live."));
      };
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
    });

    this.ws.onmessage = (event) => {
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : null;
        if (!data) return;
        if (data.setupComplete) {
          this.opened = true;
          this.callbacks.onOpen?.();
          return;
        }
        const sc = data.serverContent;
        if (sc) {
          const parts = sc.modelTurn?.parts ?? [];
          for (const part of parts) {
            if (part.text) this.callbacks.onText?.(part.text);
            if (part.inlineData?.data) {
              const bytes = fromBase64(part.inlineData.data);
              const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2);
              this.callbacks.onAudio?.(pcm, 24000);
            }
          }
          if (sc.turnComplete) this.callbacks.onTurnComplete?.();
        }
        if (data.error) this.callbacks.onError?.(String(data.error.message || data.error));
      } catch (error) {
        this.callbacks.onError?.(error instanceof Error ? error.message : String(error));
      }
    };
    this.ws.onclose = (ev) => {
      this.opened = false;
      this.callbacks.onClose?.(ev.reason || undefined);
    };
    this.ws.onerror = () => {
      this.callbacks.onError?.("خطأ في اتصال Gemini Live.");
    };
  }

  sendAudio(pcm16: Int16Array): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.opened) return;
    const bytes = new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength);
    const msg = {
      realtimeInput: {
        mediaChunks: [{ mimeType: "audio/pcm;rate=16000", data: toBase64(bytes) }],
      },
    };
    this.ws.send(JSON.stringify(msg));
  }

  sendText(text: string): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.opened) return;
    const msg = {
      clientContent: {
        turns: [{ role: "user", parts: [{ text }] }],
        turnComplete: true,
      },
    };
    this.ws.send(JSON.stringify(msg));
  }

  stop(): void {
    try { this.ws?.close(); } catch { /* ignore */ }
    this.ws = null;
    this.opened = false;
  }
}

export function isGeminiLiveSupported(): boolean {
  return typeof WebSocket !== "undefined";
}
