import { test } from "node:test";
import assert from "node:assert/strict";
import { handleHifzSync } from "../freebuff-sites-build/hifz-sync.js";
import {
  deleteRemoteSync,
  disableSync,
  enableSync,
  fingerprintState,
  generateSyncKey,
  isValidSyncKey,
  loadSyncConfig,
  pairSync,
  stripForUpload,
  syncNow,
} from "../src/lib/hifz/cloudSync.ts";
import { defaultState, createPlan, recordAttempt, mergeHifzStates } from "../src/lib/hifz/engine.ts";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function memoryBucket() {
  const store = new Map();
  let puts = 0;
  return {
    get: async (key) => {
      if (!store.has(key)) return null;
      const text = store.get(key);
      return { text: async () => text };
    },
    put: async (key, value) => {
      puts += 1;
      store.set(key, String(value));
    },
    delete: async (key) => {
      store.delete(key);
    },
    keys: () => Array.from(store.keys()),
    raw: (key) => store.get(key),
    puts: () => puts,
  };
}

function makeFetch(bucket, opts = {}) {
  return async (input, init = {}) => {
    if (opts.offline) throw new TypeError("Failed to fetch");
    const url = new URL(String(input), "https://thimar.freebuff.page");
    const headers = new Headers(init.headers || {});
    const request = new Request(url, {
      method: init.method || "GET",
      headers,
      body: init.body,
    });
    const response = await handleHifzSync(request, { FILES: bucket }, url);
    if (!response) return new Response("not found", { status: 404 });
    return response;
  };
}

function sampleState(name, surah) {
  let state = defaultState();
  if (name) state = { ...state, profile: { ...state.profile, xp: 50 } };
  const created = createPlan(
    state,
    { kind: "surah", mode: "manual", surah, dailyAyahs: 3, startDate: "2026-12-22" },
    1_700_000_000_000 + surah,
  );
  state = created.state;
  state = recordAttempt(
    state,
    {
      units: [{ surah, from: 1, to: 1 }],
      method: "written",
      kind: "test",
      accuracy: 1,
      wordCount: 4,
      errors: [],
    },
    1_700_000_000_000 + surah * 10,
  );
  return state;
}

test("generateSyncKey: 43-char base64url and validates", () => {
  const a = generateSyncKey();
  const b = generateSyncKey();
  assert.equal(a.length, 43);
  assert.equal(isValidSyncKey(a), true);
  assert.equal(isValidSyncKey(b), true);
  assert.notEqual(a, b);
  assert.equal(isValidSyncKey("short"), false);
  assert.equal(isValidSyncKey("a".repeat(42) + "!"), false);
});

test("enable/pair/disable config lifecycle per account", () => {
  const storage = memoryStorage();
  const cfg = enableSync("guest-1", storage);
  assert.equal(cfg.enabled, true);
  assert.equal(isValidSyncKey(cfg.key), true);
  assert.equal(loadSyncConfig("guest-1", storage).key, cfg.key);
  assert.equal(loadSyncConfig("guest-2", storage), null);

  const other = generateSyncKey();
  const paired = pairSync("guest-2", other, storage);
  assert.equal(paired.key, other);
  assert.equal(paired.version, 0);
  assert.equal(pairSync("guest-2", "bad", storage), null);
  assert.equal(disableSync("guest-1", storage).enabled, false);
  assert.equal(loadSyncConfig("guest-1", storage).enabled, false);
});

test("server: validates key, origin, payload and stores under SHA-256 only", async () => {
  const bucket = memoryBucket();
  const key = generateSyncKey();
  const fetchImpl = makeFetch(bucket);
  const bad = await fetchImpl("/api/hifz/sync", { headers: { "X-Hifz-Sync-Key": "bad" } });
  assert.equal(bad.status, 400);

  const badOrigin = await fetchImpl("/api/hifz/sync", {
    headers: { "X-Hifz-Sync-Key": key, Origin: "https://evil.example" },
  });
  assert.equal(badOrigin.status, 403);

  const state = sampleState("A", 1);
  const post = await fetchImpl("/api/hifz/sync", {
    method: "POST",
    headers: { "X-Hifz-Sync-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: 0, deviceId: "dev-a", state }),
  });
  assert.equal(post.status, 200);
  assert.equal((await post.json()).version, 1);
  const keys = bucket.keys();
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^hifz-sync\/v1\/[a-f0-9]{64}\.json$/);
  assert.equal(keys[0].includes(key), false, "raw sync key must never be stored");
  assert.equal(bucket.raw(keys[0]).includes(key), false);

  const invalid = await fetchImpl("/api/hifz/sync", {
    method: "POST",
    headers: { "X-Hifz-Sync-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: 1, state: { version: 2 } }),
  });
  assert.equal(invalid.status, 400);

  const conflict = await fetchImpl("/api/hifz/sync", {
    method: "POST",
    headers: { "X-Hifz-Sync-Key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ baseVersion: 0, state }),
  });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).version, 1);

  const otherKey = await fetchImpl("/api/hifz/sync", { headers: { "X-Hifz-Sync-Key": generateSyncKey() } });
  assert.equal(otherKey.status, 200);
  assert.deepEqual(await otherKey.json(), { exists: false, version: 0 });
});

test("server without FILES binding returns 503 SYNC_NOT_CONFIGURED", async () => {
  const key = generateSyncKey();
  const request = new Request("https://thimar.freebuff.page/api/hifz/sync", {
    headers: { "X-Hifz-Sync-Key": key },
  });
  const response = await handleHifzSync(request, {}, new URL(request.url));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "SYNC_NOT_CONFIGURED");
});

test("two devices sync, merge without loss or duplicates, and strip companion messages", async () => {
  const bucket = memoryBucket();
  const fetchImpl = makeFetch(bucket);
  const storageA = memoryStorage();
  const storageB = memoryStorage();
  const key = generateSyncKey();
  pairSync("guest-a", key, storageA);
  pairSync("guest-b", key, storageB);

  // الجهاز أ: خطة الفاتحة + رسالة رفيق
  let stateA = sampleState("A", 1);
  stateA = { ...stateA, assistant: { messages: [{ id: "m1", role: "user", text: "سر خاص", at: 1 }] } };
  const resA = await syncNow(stateA, "guest-a", { storage: storageA, fetchImpl, now: 1000 });
  assert.equal(resA.ok, true);
  assert.equal(resA.config.version, 1);
  assert.equal(resA.state.plans.length, 1);

  // لا تُخزن رسائل المحادثة على الخادم
  const raw = bucket.raw(bucket.keys()[0]);
  assert.equal(raw.includes("سر خاص"), false);
  assert.deepEqual(JSON.parse(raw).state.assistant.messages, []);
  assert.equal(stripForUpload(stateA).assistant.messages.length, 0);

  // الجهاز ب: خطة البقرة ثم مزامنة → يحصل على خطة أ + خطته دون تكرار
  let stateB = sampleState("B", 2);
  const resB = await syncNow(stateB, "guest-b", { storage: storageB, fetchImpl, now: 2000 });
  assert.equal(resB.ok, true);
  assert.equal(resB.merged, true);
  assert.equal(resB.config.version, 2);
  const surahsB = resB.state.plans.map((p) => p.surah).sort();
  assert.deepEqual(surahsB, [1, 2]);
  assert.equal(resB.state.plans.length, 2);
  assert.equal(resB.state.attempts.length, 2);
  assert.equal(resB.state.assistant.messages.length, 0);

  // الجهاز أ يزامن مجددًا → يستلم خطة ب دون تكرار خطته
  const resA2 = await syncNow(stateA, "guest-a", { storage: storageA, fetchImpl, now: 3000 });
  assert.equal(resA2.ok, true);
  assert.equal(resA2.merged, true);
  assert.equal(resA2.state.plans.length, 2);
  assert.equal(new Set(resA2.state.plans.map((p) => p.id)).size, 2);
  // رسائل المحادثة المحلية تبقى على جهاز أ
  assert.equal(resA2.state.assistant.messages.length, 1);

  // مزامنة بلا تغيير → لا رفع جديد (كل شيء محدث)
  const putsBefore = bucket.puts();
  const resA3 = await syncNow(resA2.state, "guest-a", { storage: storageA, fetchImpl, now: 4000 });
  assert.equal(resA3.ok, true);
  assert.equal(bucket.puts(), putsBefore);
  assert.equal(fingerprintState(resA3.state), fingerprintState(resA2.state));
});

test("concurrent update conflict (409) is merged and retried without overwriting", async () => {
  const bucket = memoryBucket();
  const serverFetch = makeFetch(bucket);
  const storageA = memoryStorage();
  const storageB = memoryStorage();
  const key = generateSyncKey();
  pairSync("guest-a", key, storageA);
  pairSync("guest-b", key, storageB);

  const base = sampleState("base", 1);
  assert.equal((await syncNow(base, "guest-a", { storage: storageA, fetchImpl: serverFetch, now: 100 })).ok, true);

  // الجهاز ب يزامن أولًا (الإصدار 2)
  const stateB = sampleState("B", 2);
  const resB = await syncNow(stateB, "guest-b", { storage: storageB, fetchImpl: serverFetch, now: 200 });
  assert.equal(resB.ok, true);
  assert.equal(resB.config.version, 2);

  // الجهاز أ يحمل نسخة قديمة (version=1) ثم يرفع بينما الخادم صار 2 → 409 → دمج
  const staleA = mergeHifzStates(base, sampleState("A2", 3));
  const fetchWithRace = async (input, init = {}) => {
    if ((init.method || "GET") === "POST") {
      const body = JSON.parse(init.body);
      // نجبر التعارض بجعل baseVersion قديمًا في أول محاولة فقط
      if (body.baseVersion === 1 && !fetchWithRace.raced) {
        fetchWithRace.raced = true;
        body.baseVersion = 0;
        init = { ...init, body: JSON.stringify(body) };
      }
    }
    return serverFetch(input, init);
  };
  const resA = await syncNow(staleA, "guest-a", { storage: storageA, fetchImpl: fetchWithRace, now: 300 });
  assert.equal(resA.ok, true);
  assert.equal(resA.merged, true);
  const surahs = resA.state.plans.map((p) => p.surah).sort();
  assert.deepEqual(surahs, [1, 2, 3]);
  assert.equal(resA.state.plans.length, 3);
  assert.equal(resA.config.version, 3);
});

test("offline sync keeps local data, records error, then recovers when online", async () => {
  const bucket = memoryBucket();
  const storage = memoryStorage();
  const key = generateSyncKey();
  pairSync("guest-a", key, storage);
  const state = sampleState("off", 1);

  const offline = await syncNow(state, "guest-a", {
    storage,
    fetchImpl: makeFetch(bucket, { offline: true }),
    now: 100,
  });
  assert.equal(offline.ok, false);
  assert.equal(offline.code, "NETWORK");
  assert.equal(offline.state, state, "local state must be returned untouched");
  assert.equal(offline.config.enabled, true);
  assert.match(offline.config.lastError, /اتصال/);
  assert.equal(offline.config.version, 0);

  const online = await syncNow(state, "guest-a", { storage, fetchImpl: makeFetch(bucket), now: 200 });
  assert.equal(online.ok, true);
  assert.equal(online.config.version, 1);
  assert.equal(online.config.lastError, undefined);
  assert.equal(online.config.lastSyncAt, 200);
});

test("deleteRemoteSync removes the remote copy, local state untouched", async () => {
  const bucket = memoryBucket();
  const storage = memoryStorage();
  const fetchImpl = makeFetch(bucket);
  pairSync("guest-a", generateSyncKey(), storage);
  const state = sampleState("del", 1);
  assert.equal((await syncNow(state, "guest-a", { storage, fetchImpl, now: 100 })).ok, true);
  assert.equal(bucket.keys().length, 1);
  assert.equal(await deleteRemoteSync("guest-a", { storage, fetchImpl }), true);
  assert.equal(bucket.keys().length, 0);
  const cfg = loadSyncConfig("guest-a", storage);
  assert.equal(cfg.enabled, true, "deleting remote does not silently change local config");
  assert.equal(state.plans.length, 1);
});
