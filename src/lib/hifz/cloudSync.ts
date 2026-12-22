/*
 * المزامنة السحابية لنظام الحفظ — جهة العميل.
 * - تعمل دون إنترنت: كل شيء محلي أولًا، والمزامنة تُؤجَّل وتُعاد تلقائيًا عند عودة الاتصال.
 * - مفتاح المزامنة عشوائي 256 بت يُنشأ على الجهاز؛ الخادم يرى بصمته فقط.
 * - الدمج عبر mergeHifzStates (LWW + اتحاد) بلا فقدان أو تكرار، مع حل التعارضات (409)
 *   بإعادة الدمج والمحاولة.
 * - لا تُرسل رسائل رفيق الحفظ إلى الخادم (خصوصية)، وتبقى محليًا.
 */

import { mergeHifzStates } from "./engine.ts";
import type { HifzState } from "./types.ts";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type HifzSyncConfig = {
  key: string;
  enabled: boolean;
  version: number;
  lastSyncAt?: number;
  lastError?: string;
  deviceId: string;
};

export type SyncResult = {
  ok: boolean;
  state: HifzState;
  config: HifzSyncConfig | null;
  merged: boolean;
  message: string;
  code?: string;
};

const SYNC_PREFIX = "thimar.hifz.sync.v1.";
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_ATTEMPTS = 4;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function syncStorageKey(accountId: string): string {
  return `${SYNC_PREFIX}${accountId}`;
}

export function isValidSyncKey(key: string): boolean {
  return KEY_RE.test(String(key || "").trim());
}

export function generateSyncKey(): string {
  const bytes = new Uint8Array(32);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const b64 = typeof btoa === "function" ? btoa(binary) : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function maskSyncKey(key: string): string {
  if (!key) return "";
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

export function loadSyncConfig(accountId: string, storage: StorageLike | null = defaultStorage()): HifzSyncConfig | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(syncStorageKey(accountId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HifzSyncConfig>;
    if (!parsed || typeof parsed.key !== "string") return null;
    return {
      key: parsed.key,
      enabled: Boolean(parsed.enabled),
      version: Number.isInteger(parsed.version) ? Number(parsed.version) : 0,
      lastSyncAt: typeof parsed.lastSyncAt === "number" ? parsed.lastSyncAt : undefined,
      lastError: typeof parsed.lastError === "string" ? parsed.lastError : undefined,
      deviceId: typeof parsed.deviceId === "string" && parsed.deviceId ? parsed.deviceId : makeDeviceId(storage),
    };
  } catch {
    return null;
  }
}

export function saveSyncConfig(accountId: string, config: HifzSyncConfig, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(syncStorageKey(accountId), JSON.stringify(config));
  } catch {
    /* ignore */
  }
}

function makeDeviceId(storage: StorageLike | null): string {
  const id = `dev-${Math.random().toString(36).slice(2, 10)}`;
  try {
    storage?.setItem("thimar.hifz.deviceId", id);
  } catch {
    /* ignore */
  }
  return id;
}

function deviceIdOf(storage: StorageLike | null): string {
  try {
    const existing = storage?.getItem("thimar.hifz.deviceId");
    if (existing) return existing;
  } catch {
    /* ignore */
  }
  return makeDeviceId(storage);
}

export function enableSync(accountId: string, storage: StorageLike | null = defaultStorage()): HifzSyncConfig {
  const existing = loadSyncConfig(accountId, storage);
  const config: HifzSyncConfig = {
    key: existing?.key && isValidSyncKey(existing.key) ? existing.key : generateSyncKey(),
    enabled: true,
    version: 0,
    lastSyncAt: existing?.lastSyncAt,
    deviceId: existing?.deviceId ?? deviceIdOf(storage),
  };
  saveSyncConfig(accountId, config, storage);
  return config;
}

export function pairSync(accountId: string, key: string, storage: StorageLike | null = defaultStorage()): HifzSyncConfig | null {
  const clean = String(key || "").trim();
  if (!isValidSyncKey(clean)) return null;
  const existing = loadSyncConfig(accountId, storage);
  const config: HifzSyncConfig = {
    key: clean,
    enabled: true,
    version: 0,
    lastSyncAt: undefined,
    deviceId: existing?.deviceId ?? deviceIdOf(storage),
  };
  saveSyncConfig(accountId, config, storage);
  return config;
}

export function disableSync(accountId: string, storage: StorageLike | null = defaultStorage()): HifzSyncConfig | null {
  const existing = loadSyncConfig(accountId, storage);
  if (!existing) return null;
  const config: HifzSyncConfig = { ...existing, enabled: false };
  saveSyncConfig(accountId, config, storage);
  return config;
}

/** إزالة رسائل المحادثة من النسخة المرفوعة (تبقى محلية). */
export function stripForUpload(state: HifzState): HifzState {
  return { ...state, assistant: { messages: [] } };
}

/** بصمة مختصرة لمحتوى التقدم (بدون updatedAt ورسائل المحادثة) لتفادي المزامنة المتكررة. */
export function fingerprintState(state: HifzState): string {
  const core = {
    plans: state.plans,
    days: state.days,
    ayat: state.ayat,
    attempts: state.attempts,
    errors: state.errors,
    hardAyahs: state.hardAyahs,
    sessions: state.sessions,
    reviews: state.reviews,
    placements: state.placements,
    juzTests: state.juzTests,
    finalTest: state.finalTest ?? null,
    certificates: state.certificates,
    badges: state.badges,
    reports: state.reports,
    settings: state.settings,
    profile: state.profile,
  };
  const text = JSON.stringify(core);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16)}-${h2.toString(16)}-${text.length}`;
}

export type SyncOptions = {
  storage?: StorageLike | null;
  fetchImpl?: typeof fetch;
  now?: number;
  baseUrl?: string;
};

type RemoteDoc = {
  exists: boolean;
  version: number;
  updatedAt?: number;
  state?: HifzState;
};

function baseFrom(options: SyncOptions): string {
  return (options.baseUrl ?? "").replace(/\/+$/, "");
}

async function remoteRequest(
  method: "GET" | "POST" | "DELETE",
  key: string,
  fetchImpl: typeof fetch,
  base: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await fetchImpl(`${base}/api/hifz/sync`, {
    method,
    headers: {
      "X-Hifz-Sync-Key": key,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: response.status, data };
}

function normalizeRemote(data: Record<string, unknown>): RemoteDoc {
  const state = data.state as HifzState | undefined;
  const exists = Boolean(data.exists ?? data.ok) && Boolean(state);
  return {
    exists,
    version: Number.isInteger(data.version) ? Number(data.version) : 0,
    updatedAt: typeof data.updatedAt === "number" ? data.updatedAt : undefined,
    state: exists ? state : undefined,
  };
}

/**
 * مزامنة الآن: GET → دمج → POST مع baseVersion، ومع تعارض 409 يُعاد الدمج والمحاولة.
 * عند الفشل لا تُفقد أي بيانات محلية؛ تُحفظ حالة الخطأ في الإعدادات hanya.
 */
export async function syncNow(state: HifzState, accountId: string, options: SyncOptions = {}): Promise<SyncResult> {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now();
  const base = baseFrom(options);
  const config = loadSyncConfig(accountId, storage);
  if (!config || !config.enabled || !isValidSyncKey(config.key)) {
    return { ok: false, state, config, merged: false, message: "المزامنة غير مفعّلة على هذا الجهاز.", code: "DISABLED" };
  }
  let local = state;
  let version = config.version ?? 0;
  let mergedAny = false;
  const key = config.key;

  const fail = (code: string, message: string): SyncResult => {
    const nextConfig: HifzSyncConfig = { ...config, lastError: message };
    saveSyncConfig(accountId, nextConfig, storage);
    return { ok: false, state: local, config: nextConfig, merged: mergedAny, message, code };
  };

  try {
    let remote: RemoteDoc | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (!remote) {
        const res = await remoteRequest("GET", key, fetchImpl, base);
        if (res.status === 400) return fail("INVALID_SYNC_KEY", "مفتاح المزامنة غير صالح.");
        if (res.status === 429) return fail("RATE_LIMITED", "طلبات كثيرة؛ ستُعاد المزامنة تلقائيًا بعد قليل.");
        if (res.status === 503) return fail("SYNC_NOT_CONFIGURED", "المزامنة السحابية غير مهيأة على الخادم حاليًا.");
        if (res.status !== 200) return fail("SYNC_HTTP_ERROR", `تعذّرت المزامنة (HTTP ${res.status}).`);
        remote = normalizeRemote(res.data);
        version = remote.version;
      }

      let merged = local;
      if (remote.exists && remote.state) {
        merged = mergeHifzStates(local, remote.state);
        if (fingerprintState(merged) !== fingerprintState(local)) mergedAny = true;
      }

      // لا جديد محليًا فوق النسخة السحابية؟
      if (remote.exists && remote.state) {
        const remoteCore = stripForUpload(remote.state);
        const mergedCore = stripForUpload(merged);
        if (JSON.stringify(remoteCore) === JSON.stringify(mergedCore) && remote.version === version) {
          const nextConfig: HifzSyncConfig = {
            ...config,
            enabled: true,
            version: remote.version,
            lastSyncAt: now,
            lastError: undefined,
          };
          saveSyncConfig(accountId, nextConfig, storage);
          return { ok: true, state: merged, config: nextConfig, merged: mergedAny, message: mergedAny ? "تمت المزامنة ودمج تقدم الجهاز الآخر ✓" : "كل شيء محدّث ✓" };
        }
      }

      const uploadState: HifzState = { ...stripForUpload(merged), updatedAt: now };
      const post = await remoteRequest("POST", key, fetchImpl, base, {
        baseVersion: remote.version,
        deviceId: config.deviceId,
        state: uploadState,
      });
      if (post.status === 409) {
        remote = normalizeRemote({ ...post.data, exists: Boolean(post.data.exists) });
        version = remote.version;
        continue;
      }
      if (post.status === 413) return fail("PAYLOAD_TOO_LARGE", "حجم بيانات الحفظ أكبر من حد المزامنة (1.5MB). صدّر نسخة احتياطية واحذف بعض السجلات القديمة.");
      if (post.status === 429) return fail("RATE_LIMITED", "طلبات كثيرة؛ ستُعاد المزامنة تلقائيًا بعد قليل.");
      if (post.status !== 200) return fail("SYNC_HTTP_ERROR", `تعذّر رفع البيانات (HTTP ${post.status}).`);
      const newVersion = Number.isInteger(post.data.version) ? Number(post.data.version) : remote.version + 1;
      const finalState: HifzState = { ...merged, updatedAt: now };
      const nextConfig: HifzSyncConfig = {
        ...config,
        enabled: true,
        version: newVersion,
        lastSyncAt: now,
        lastError: undefined,
      };
      saveSyncConfig(accountId, nextConfig, storage);
      return {
        ok: true,
        state: finalState,
        config: nextConfig,
        merged: mergedAny,
        message: mergedAny ? "تمت المزامنة ودمج تقدم الجهاز الآخر ✓" : "تم رفع تقدمك للسحابة ✓",
      };
    }
    return fail("CONFLICT", "تعارضت النسخ أكثر من مرة؛ أعد المحاولة.");
  } catch {
    return fail("NETWORK", "لا يوجد اتصال بالإنترنت — حُفظ تقدمك محليًا وستُعاد المزامنة تلقائيًا.");
  }
}

/** حذف النسخة السحابية المرتبطة بالمفتاح (عند إلغاء الربط مع الحذف). */
export async function deleteRemoteSync(accountId: string, options: SyncOptions = {}): Promise<boolean> {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const fetchImpl = options.fetchImpl ?? fetch;
  const config = loadSyncConfig(accountId, storage);
  if (!config || !isValidSyncKey(config.key)) return false;
  try {
    const res = await remoteRequest("DELETE", config.key, fetchImpl, baseFrom(options));
    return res.status === 200 || res.status === 503;
  } catch {
    return false;
  }
}
