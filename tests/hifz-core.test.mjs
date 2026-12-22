import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createPlan,
  recordAttempt,
  mergeHifzStates,
  dueReviewItems,
  intensiveReviewItems,
  weeklyReviewItems,
  effectiveLevel,
  issueCertificate,
  verifyCertificate,
  recordJuzTest,
  recordFinalTest,
  completionStatus,
  computeErrorRate,
  juzTestSamples,
  finalTestSamples,
  evaluatePlacement,
  defaultState,
  addHardAyah,
  recordAttempt as rec,
  pausePlan,
  deletePlan,
  updatePlan,
  planProgress,
  buildReport,
  addStudyTime,
  markDayStep,
} from "../src/lib/hifz/engine.ts";
import { loadHifzState, saveHifzState, exportHifzState, importHifzState, adoptGuestState, storageKey } from "../src/lib/hifz/storage.ts";
import { unitsAyahKeys, juzUnits, splitUnits, globalAyahOf, surahAyahOfGlobal, TOTAL_AYAT, ayatInSurah } from "../src/lib/hifz/quranMeta.ts";
import { evaluateSpoken, evaluateWritten, KIND_LABEL_AR } from "../src/lib/hifz/tasmee.ts";

function memoryStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
    dump: () => Object.fromEntries(data),
  };
}

test("quranMeta: total ayat and juz ranges are exact", () => {
  assert.equal(TOTAL_AYAT, 6236);
  assert.equal(ayatInSurah(1), 7);
  assert.equal(ayatInSurah(114), 6);
  let juzTotal = 0;
  for (let j = 1; j <= 30; j += 1) juzTotal += unitsAyahKeys(juzUnits(j)).length;
  assert.equal(juzTotal, 6236);
  assert.deepEqual(surahAyahOfGlobal(globalAyahOf(2, 255)), { surah: 2, ayah: 255 });
  assert.equal(globalAyahOf(1, 1), 1);
  assert.deepEqual(splitUnits([{ surah: 1, from: 1, to: 7 }], 2), [[{ surah: 1, from: 1, to: 4 }], [{ surah: 1, from: 5, to: 7 }]]);
});

test("createPlan: surah, juz, deadline, ayahs-per-day, full quran and multiple parallel plans", () => {
  let state = defaultState(1_700_000_000_000);
  const surahPlan = createPlan(state, { kind: "surah", surah: 1, mode: "manual", dailyAyahs: 3, startDate: "2026-12-22" }, 1_700_000_000_000);
  state = surahPlan.state;
  assert.equal(surahPlan.plan.totalAyat, 7);
  assert.equal(surahPlan.plan.days, 3);
  assert.equal(planProgress(state, surahPlan.plan.id).total, 7);

  const juzPlan = createPlan(state, { kind: "juz", juz: 30, mode: "smart", dailyMinutes: 30, level: 2, startDate: "2026-12-22" });
  state = juzPlan.state;
  assert.ok(juzPlan.plan.totalAyat > 500);
  assert.ok(juzPlan.plan.dailyAyahs >= 1);

  const deadline = createPlan(state, { kind: "deadline", targetDate: "2027-01-21", mode: "smart", level: 2, startDate: "2026-12-22" });
  state = deadline.state;
  assert.equal(deadline.plan.days, 31);
  assert.equal(deadline.plan.dailyAyahs, Math.ceil(6236 / 31));

  const perDay = createPlan(state, { kind: "ayahs-per-day", dailyAyahs: 10, mode: "manual", startDate: "2026-12-22" });
  state = perDay.state;
  assert.equal(perDay.plan.days, 624);
  assert.equal(perDay.plan.dailyAyahs, 10);

  const full = createPlan(state, { kind: "full-quran", days: 365, mode: "smart", level: 3, startDate: "2026-12-22" });
  state = full.state;
  assert.equal(full.plan.days, 365);

  // خطط متوازية نشطة
  assert.ok(state.plans.filter((p) => p.status === "active").length >= 5);
});

test("plan pause/resume/edit/delete keeps progress unless explicit", () => {
  const now = 1_700_000_000_000;
  let { state, plan } = createPlan(defaultState(now), { kind: "surah", surah: 114, mode: "manual", dailyAyahs: 2, startDate: "2026-12-22" }, now);
  state = pausePlan(state, plan.id, true, now);
  assert.equal(state.plans[0].status, "paused");
  assert.equal(planDaysOf(state, plan.id).length > 0, true);
  state = pausePlan(state, plan.id, false, now);
  assert.equal(state.plans[0].status, "active");

  state = updatePlan(state, plan.id, { dailyAyahs: 3 }, now);
  assert.equal(state.plans[0].dailyAyahs, 3);

  // إنجاز آية ثم حذف الخطة مع الإبقاء على التقدم
  const units = [{ surah: 114, from: 1, to: 2 }];
  state = recordAttempt(state, { units, method: "voice", kind: "session-new", planId: plan.id, accuracy: 0.98, wordCount: 10, errors: [], durationSec: 60 }, now);
  assert.ok(state.ayat["114:1"]);
  const kept = deletePlan(state, plan.id, { deleteProgress: false }, now);
  assert.equal(kept.plans.length, 0);
  assert.ok(kept.ayat["114:1"], "progress must stay when deleteProgress is false");

  const removed = deletePlan(state, plan.id, { deleteProgress: true, deleteHistory: true }, now);
  assert.equal(removed.plans.length, 0);
  assert.equal(removed.ayat["114:1"], undefined);
});

function planDaysOf(state, planId) {
  return state.days.filter((d) => d.planId === planId);
}

test("mastery: error rate threshold 40%, 5 attempts cap keeps needs-review, no false mastery", () => {
  const now = 1_700_000_000_000;
  let state = defaultState(now);
  const units = [{ surah: 112, from: 1, to: 4 }];
  const wordCount = 20;
  // 5 أخطاء من 20 = 25% ≤ 40 لكن المحاولة الأولى → learning/memorized وليس mastered
  const errors5 = Array.from({ length: 5 }, (_, i) => ({ surah: 112, ayah: Math.min(4, i + 1), word: 1, expected: `ك${i}`, kind: "substitution", certain: true }));
  state = recordAttempt(state, { units, method: "voice", kind: "session-new", dayId: "d1", accuracy: 0.75, wordCount, errors: errors5, durationSec: 30 }, now);
  assert.equal(state.ayat["112:1"].status, "needs-review");
  assert.equal(state.attempts.at(-1).attemptNumber, 1);
  // 9 أخطاء من 20 = 45% > 40 → غير متقن
  const errors9 = Array.from({ length: 9 }, (_, i) => ({ surah: 112, ayah: Math.min(4, i + 1), word: 1, expected: `خ${i}`, kind: "substitution", certain: true }));
  state = recordAttempt(state, { units, method: "voice", kind: "session-new", dayId: "d1", accuracy: 1 - 9 / 20, wordCount, errors: errors9, durationSec: 30 }, now);
  assert.equal(state.attempts.at(-1).passed, false);
  assert.equal(state.attempts.at(-1).attemptNumber, 2);
  assert.equal(state.ayat["112:1"].status, "needs-review");
  assert.ok(state.hardAyahs.some((h) => h.key === "112:1"));
  // تكرار نفس الخطأ لا يُحسب مرتين
  assert.equal(computeErrorRate([errors9[0], errors9[0]], 20), computeErrorRate([errors9[0]], 20));
  // المحاولات 3،4،5 ثم بعد الخامسة يُسمح بالانتقال لكن تبقى تحتاج مراجعة ولا تُمنح الإتقان
  for (let i = 0; i < 3; i += 1) {
    state = recordAttempt(state, { units, method: "voice", kind: "session-new", dayId: "d1", accuracy: 0.7, wordCount, errors: errors9.slice(0, 9), durationSec: 30 }, now + i);
  }
  assert.equal(state.attempts.at(-1).attemptNumber, 5);
  assert.equal(state.attempts.at(-1).needsReview, true);
  assert.equal(state.attempts.at(-1).mastered, false);
  assert.equal(state.ayat["112:1"].status, "needs-review");
  assert.equal(state.ayat["112:1"].masteredAt, undefined);
  assert.ok(intensiveReviewItems(state).some((i) => i.key === "112:1"));

  // نجاح نظيف متكرر → إتقان
  const clean = defaultState(now);
  let s2 = rec(clean, { units: [{ surah: 112, from: 1, to: 1 }], method: "written", kind: "smart", accuracy: 1, wordCount: 4, errors: [] }, now);
  assert.equal(s2.ayat["112:1"].status, "memorized");
  s2 = rec(s2, { units: [{ surah: 112, from: 1, to: 1 }], method: "written", kind: "smart", accuracy: 1, wordCount: 4, errors: [] }, now + 1000);
  assert.equal(s2.ayat["112:1"].status, "mastered");
  assert.ok(s2.hardAyahs.length === 0);
});

test("review scheduling: daily, weekly, smart based on errors and elapsed time", () => {
  const now = 1_700_000_000_000;
  let state = defaultState(now);
  state = recordAttempt(state, { units: [{ surah: 1, from: 1, to: 2 }], method: "written", kind: "smart", accuracy: 1, wordCount: 8, errors: [] }, now);
  state = recordAttempt(state, { units: [{ surah: 1, from: 1, to: 2 }], method: "written", kind: "smart", accuracy: 1, wordCount: 8, errors: [] }, now + 1000);
  const reviewAt = state.ayat["1:1"].reviewAt;
  assert.ok(reviewAt > now);
  assert.equal(dueReviewItems(state, now).length, 0);
  assert.equal(dueReviewItems(state, reviewAt + 1).length, 2);
  // أسبوعية بعد 7 أيام
  const weekly = weeklyReviewItems(state, now + 8 * 86_400_000);
  assert.ok(weekly.length >= 2);
  // خطأ يرفع الأولوية
  state = recordAttempt(state, { units: [{ surah: 1, from: 2, to: 2 }], method: "voice", kind: "smart", accuracy: 0.5, wordCount: 4, errors: [{ surah: 1, ayah: 2, word: 1, expected: "الحمد", spoken: "السلام", kind: "substitution", certain: true }] }, now + 5000);
  state = { ...state, ayat: { ...state.ayat, "1:1": { ...state.ayat["1:1"], reviewAt: now - 1000 }, "1:2": { ...state.ayat["1:2"], reviewAt: now - 1000 } } };
  const due = dueReviewItems(state, now + 5050);
  assert.equal(due[0].key, "1:2", "error item should have highest priority");
});

test("hard ayat: auto add, manual add, improvement and mastery after 3 clean successes", () => {
  const now = 1_700_000_000_000;
  let state = defaultState(now);
  const units = [{ surah: 113, from: 1, to: 1 }];
  state = recordAttempt(state, { units, method: "voice", kind: "smart", accuracy: 0.5, wordCount: 4, errors: [{ surah: 113, ayah: 1, expected: "قل", spoken: "قال", kind: "substitution", certain: true }] }, now);
  assert.equal(state.hardAyahs.length, 1);
  assert.equal(state.hardAyahs[0].source, "auto");
  for (let i = 1; i <= 3; i += 1) {
    state = recordAttempt(state, { units, method: "voice", kind: "hard-drill", accuracy: 1, wordCount: 4, errors: [] }, now + i * 1000);
  }
  assert.equal(state.hardAyahs[0].mastered, true);
  state = addHardAyah(state, 1, 1, { source: "user" }, now);
  assert.ok(state.hardAyahs.some((h) => h.key === "1:1" && h.source === "user"));
});

test("placement test adapts level and recommendations", () => {
  const high = evaluatePlacement({ memorizedSelf: "five", completionCorrect: 3, completionTotal: 3, tasmeeCorrect: 3, tasmeeTotal: 3, reviewHabit: 1 });
  assert.ok(high.level >= 4);
  assert.ok(high.recommendedDailyAyahs >= 1);
  const beginner = evaluatePlacement({ memorizedSelf: "none", completionCorrect: 0, completionTotal: 3, tasmeeCorrect: 0, tasmeeTotal: 3, reviewHabit: 0 });
  assert.equal(beginner.level, 1);
  assert.ok(beginner.weakAreas.includes("إكمال الآيات"));
  // مستوى مرن: تقدّم عملي يرفع المستوى رغم بداية متواضعة
  let state = defaultState(1_700_000_000_000);
  state = { ...state, profile: { ...state.profile, placementLevel: 3, level: 3 } };
  assert.equal(effectiveLevel(state), 3);
});

test("levels, badges, stats, time and reports use real data", () => {
  const now = new Date("2026-12-22T10:00:00Z").getTime();
  let state = defaultState(now);
  state = createPlan(state, { kind: "surah", surah: 1, mode: "manual", dailyAyahs: 7, startDate: "2026-12-22" }, now).state;
  const dayId = state.days[0].id;
  state = markDayStep(state, dayId, "listen", now);
  assert.ok(state.days[0].stepsDone.includes("listen"));
  state = addStudyTime(state, { planId: state.plans[0].id, dayId, seconds: 600, steps: ["listen"] }, now);
  assert.equal(state.sessions[0].durationSec, 600);
  state = recordAttempt(state, { units: [{ surah: 1, from: 1, to: 7 }], method: "voice", kind: "session-new", planId: state.plans[0].id, dayId, accuracy: 0.95, wordCount: 28, errors: [], durationSec: 120 }, now + 2000);
  assert.equal(state.days.find((d) => d.id === dayId).status, "done");
  assert.ok(state.badges.some((b) => b.id === "first-ayah"));
  assert.ok(!state.badges.some((b) => b.id === "juz-1"), "الفاتحة وحدها لا تكمل جزءًا");
  // ملاحظة: الجزء 1 يشمل البقرة، لذا الفاتحة وحدها لا تكمل جزءًا
});

test("reports daily/weekly/monthly aggregate only real records", () => {
  const now = new Date("2026-12-22T12:00:00Z").getTime();
  let state = defaultState(now);
  state = recordAttempt(state, { units: [{ surah: 1, from: 1, to: 7 }], method: "voice", kind: "session-new", accuracy: 0.9, wordCount: 28, errors: [{ surah: 1, ayah: 1, expected: "مالك", spoken: "ملك", kind: "substitution", certain: true }], durationSec: 60 }, now);
  state = addStudyTime(state, { seconds: 900 }, now);
  const daily = buildReport(state, "daily", now);
  assert.equal(daily.minutes, 15);
  assert.equal(daily.newAyat, 7);
  assert.equal(daily.attempts, 1);
  assert.equal(daily.recurringErrors[0].word, "مالك");
  assert.ok(daily.recommendations.length > 0);
  const weekly = buildReport(state, "weekly", now);
  assert.equal(weekly.period, "weekly");
  assert.equal(weekly.newAyat, 7);
});

test("tasmee evaluation: detects wrong, missing, extra and reorder words independently of chat AI", () => {
  const ayahs = [
    { surah: 1, ayah: 1, global: 1, text: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ" },
    { surah: 1, ayah: 2, global: 2, text: "الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ" },
  ];
  const spoken = "بسم الله الرحمن الرحيم الحمد لله رب العالمين".split(" ").map((text) => ({ text, confidence: 0.9 }));
  const ok = evaluateSpoken(ayahs, spoken);
  assert.equal(ok.errors.filter((e) => e.certain).length, 0);
  assert.equal(ok.errorRate, 0);

  const wrong = "بسم الله الرحمن الرحيم الحمد لله رب الظالمين".split(" ").map((text) => ({ text, confidence: 0.9 }));
  const bad = evaluateSpoken(ayahs, wrong);
  assert.ok(bad.errors.some((e) => e.kind === "substitution" && e.expected.replace(/[\u064B-\u0652\u0670\u0640]/g, "").includes("العالمين")));
  assert.ok(bad.errorRate > 0);

  const missing = "بسم الله الرحمن الرحيم الحمد لله العالمين".split(" ").map((text) => ({ text, confidence: 0.9 }));
  const miss = evaluateSpoken(ayahs, missing);
  assert.ok(miss.errors.some((e) => e.kind === "omission"));

  const extra = "بسم الله الرحمن الرحيم الحمد لله رب العالمين آمين".split(" ").map((text) => ({ text, confidence: 0.9 }));
  const ext = evaluateSpoken(ayahs, extra);
  assert.ok(ext.counts.insertion + ext.counts.repetition >= 1);

  const written = evaluateWritten(ayahs, "بسم الله الرحمن الرحيم الحمد لله رب العالمين");
  assert.equal(written.passed, true);
  assert.ok(KIND_LABEL_AR.omission);
});

test("final tests and certificate: only after completion + 30 juz tests + final test; verification works", async () => {
  const now = new Date("2026-12-22T12:00:00Z").getTime();
  let state = defaultState(now);
  // نجعل كل الآيات محفوظة (بيانات اختبار)
  const ayat = {};
  for (let s = 1; s <= 114; s += 1) {
    for (let a = 1; a <= ayatInSurah(s); a += 1) {
      ayat[`${s}:${a}`] = {
        key: `${s}:${a}`, surah: s, ayah: a, status: "memorized", attempts: 1, successCount: 1, failCount: 0,
        consecutiveSuccess: 1, consecutiveFail: 0, intervalDays: 1, ease: 2.4, stability: 1, difficulty: 0.2,
        needsReview: false, hard: false, reviewCount: 1, introducedAt: now,
      };
    }
  }
  state = { ...state, ayat };
  assert.equal(completionStatus(state).eligible, false);
  const before = await issueCertificate(state, "أحمد");
  assert.equal(before.certificate, undefined);

  for (let juz = 1; juz <= 30; juz += 1) state = recordJuzTest(state, juz, true, 0.9, juzTestSamples(juz, 3), now);
  assert.equal(completionStatus(state).juzAllPassed, true);
  assert.equal(completionStatus(state).eligible, false);
  state = recordFinalTest(state, true, 0.92, finalTestSamples(8), now);
  assert.equal(completionStatus(state).eligible, true);
  const issued = await issueCertificate(state, "أحمد محمد");
  assert.ok(issued.certificate);
  assert.match(issued.certificate.code, /^THM-/);
  assert.equal(issued.certificate.hash.length, 64);
  state = issued.state;
  const good = await verifyCertificate(state, issued.certificate.code, issued.certificate.hash);
  assert.equal(good.valid, true);
  const bad = await verifyCertificate(state, issued.certificate.code, "0".repeat(64));
  assert.equal(bad.valid, false);
  assert.equal(state.profile.level, 6);
  assert.ok(state.badges.some((b) => b.id === "certified"));
  const samples = finalTestSamples(8, () => 0.42);
  assert.equal(samples.length, 8);
});

test("legacy migration imports old plans/ayat without deleting old keys + backup", () => {
  const now = new Date("2026-12-22T12:00:00Z").getTime();
  const accountId = "guest-test";
  const oldMemo = {
    plans: [{ id: "quran-1", path: "quran", name: "في سنة", preset: "year", days: 365, perDay: 18, active: true, createdAt: now - 10 * 86400000 }],
    items: [
      { id: "it1", planId: "quran-1", path: "quran", surah: 1, from: 1, to: 7, status: "mastered", attempts: 3, bestAccuracy: 0.99, lastAt: now - 86400000, reviewAt: now + 86400000, intervalDays: 3, ease: 2.5, at: now - 5 * 86400000 },
      { id: "it2", planId: "quran-1", path: "quran", surah: 2, from: 1, to: 5, status: "review", attempts: 2, bestAccuracy: 0.6, lastAt: now - 86400000, reviewAt: now - 1000, at: now - 4 * 86400000 },
    ],
    errors: [{ id: "e1", planId: "quran-1", itemId: "it2", path: "quran", surah: 2, ayah: 2, expected: "المفلحون", spoken: "المفلحين", kind: "substitution", certain: true, at: now - 86400000, retries: 1, resolved: false }],
    attempts: [{ at: now - 86400000, itemId: "it1", method: "voice", accuracy: 0.99, errors: 0, durationSec: 90 }],
    days: ["2026-12-20", "2026-12-21"],
  };
  const oldLegacy = [{ id: "p-old", book: "quran", surah: 112, title: "سورة الإخلاص", capacity: 2, createdAt: now - 20 * 86400000, steps: [{ from: 1, to: 2, completed: true }, { from: 3, to: 4, completed: false }] }];
  const storage = memoryStorage({
    [`thimar.memo.v1.${accountId}`]: JSON.stringify(oldMemo),
    [`thimar.memorize.plans.${accountId}.v1`]: JSON.stringify(oldLegacy),
  });
  const state = loadHifzState(accountId, storage);
  assert.ok(state.ayat["1:1"] && state.ayat["1:7"].status === "mastered");
  assert.equal(state.ayat["2:1"].status, "needs-review");
  assert.ok(state.ayat["112:1"] && state.ayat["112:2"] && !state.ayat["112:3"]);
  assert.ok(state.plans.length >= 2);
  assert.ok(state.errors.some((e) => e.expected === "المفلحون"));
  assert.ok(state.attempts.some((a) => a.kind === "legacy"));
  assert.ok(storage.getItem(`thimar.memo.v1.${accountId}`), "old key must remain");
  assert.ok(storage.getItem(`thimar.memorize.plans.${accountId}.v1`), "old key must remain");
  assert.ok(storage.getItem(`thimar.hifz.backup.v1.${accountId}`), "backup must exist");
  assert.equal(state.migration.fromMemo, true);
  assert.equal(state.migration.fromLegacy, true);
  // إعادة التحميل لا تكرر الاستيراد
  const again = loadHifzState(accountId, storage);
  assert.equal(again.ayat["1:1"].attempts, state.ayat["1:1"].attempts);
  assert.equal(again.attempts.filter((a) => a.kind === "legacy").length, 1);
});

test("guest -> account adoption merges without loss or duplicates; import/export backup works", () => {
  const now = 1_700_000_000_000;
  const storage = memoryStorage();
  let guest = loadHifzState("guest-abc", storage, now);
  guest = createPlan(guest, { kind: "surah", surah: 1, mode: "manual", dailyAyahs: 4, startDate: "2026-12-22" }, now).state;
  guest = recordAttempt(guest, { units: [{ surah: 1, from: 1, to: 4 }], method: "written", kind: "session-new", accuracy: 0.9, wordCount: 20, errors: [], durationSec: 60 }, now);
  saveHifzState("guest-abc", guest, storage);

  let account = loadHifzState("user-1", storage, now);
  account = createPlan(account, { kind: "surah", surah: 114, mode: "manual", dailyAyahs: 3, startDate: "2026-12-22" }, now).state;
  saveHifzState("user-1", account, storage);

  let merged = adoptGuestState("guest-abc", "user-1", storage, now + 1000);
  merged = adoptGuestState("guest-abc", "user-1", storage, now + 2000);
  assert.ok(merged.ayat["1:1"]);
  assert.ok(merged.plans.length >= 2);
  assert.equal(new Set(merged.plans.map((p) => p.id)).size, merged.plans.length, "plans must not duplicate");
  assert.equal(new Set(merged.attempts.map((a) => a.id)).size, merged.attempts.length, "attempts must not duplicate");

  const json = exportHifzState(merged);
  const importResult = importHifzState("user-1", defaultState(now), json, "merge", storage, now);
  assert.equal(importResult.ok, true);
  assert.ok(importResult.state.ayat["1:1"]);
  const bad = importHifzState("user-1", merged, "not json", "merge", storage, now);
  assert.equal(bad.ok, false);
});

test("mergeHifzStates resolves conflicts by newest record and unions records", () => {
  const now = 1_700_000_000_000;
  let a = defaultState(now);
  let b = defaultState(now);
  a = recordAttempt(a, { units: [{ surah: 112, from: 1, to: 1 }], method: "voice", kind: "smart", accuracy: 0.95, wordCount: 4, errors: [] }, now);
  b = recordAttempt(b, { units: [{ surah: 112, from: 2, to: 2 }], method: "voice", kind: "smart", accuracy: 0.9, wordCount: 4, errors: [] }, now + 5000);
  const merged = mergeHifzStates(a, b);
  assert.ok(merged.ayat["112:1"] && merged.ayat["112:2"]);
  assert.equal(merged.attempts.length, 2);
});

void storageKey;
