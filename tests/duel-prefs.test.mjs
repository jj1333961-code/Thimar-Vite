import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDuelPrefs, saveDuelPrefs, duelPrefsKey } from "../src/lib/duelPrefs.ts";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
  };
}

test("two accounts on the same device do not share the challenge name", () => {
  const storage = memoryStorage();
  saveDuelPrefs(storage, "acc-1", { name: "أحمد", showRating: true });
  saveDuelPrefs(storage, "acc-2", { name: "سارة", showRating: false });

  const first = loadDuelPrefs(storage, "acc-1", "افتراضي");
  const second = loadDuelPrefs(storage, "acc-2", "افتراضي");

  assert.equal(first.name, "أحمد");
  assert.equal(second.name, "سارة");
  assert.notEqual(first.name, second.name);
  assert.equal(first.showRating, true);
  assert.equal(second.showRating, false);
});

test("new challenge options start enabled and stay separate per account", () => {
  const storage = memoryStorage();
  const defaults = loadDuelPrefs(storage, "acc-1", "افتراضي");
  assert.equal(defaults.soundAlert, true);
  assert.equal(defaults.vibration, true);
  assert.equal(defaults.autoCopyCode, true);
  assert.equal(defaults.recordRoom, true);
  assert.equal(defaults.recordBot, true);
  assert.equal(defaults.introSeen, false);

  saveDuelPrefs(storage, "acc-1", {
    name: "أحمد",
    showRating: false,
    soundAlert: false,
    vibration: false,
    autoCopyCode: false,
    recordRoom: false,
    recordBot: false,
    introSeen: true,
  });
  const second = loadDuelPrefs(storage, "acc-2", "افتراضي");
  assert.equal(second.soundAlert, true);
  assert.equal(second.introSeen, false);
});

test("each account gets its own storage key and an empty account gets defaults", () => {
  const storage = memoryStorage();
  assert.notEqual(duelPrefsKey("acc-1"), duelPrefsKey("acc-2"));

  saveDuelPrefs(storage, "acc-1", { name: "أحمد", showRating: false }); // بقية الخيارات تُملأ بالافتراضي
  const fresh = loadDuelPrefs(storage, "acc-3", "لاعب جديد");
  assert.equal(fresh.name, "لاعب جديد");
  assert.equal(fresh.showRating, false);
});

test("legacy shared key does not leak into any account", () => {
  const storage = memoryStorage();
  storage.setItem("thimar.duel.prefs.v1", JSON.stringify({ name: "قديم", showRating: true }));
  const prefs = loadDuelPrefs(storage, "acc-1", "افتراضي");
  assert.equal(prefs.name, "افتراضي");
  assert.equal(prefs.showRating, false);
});
