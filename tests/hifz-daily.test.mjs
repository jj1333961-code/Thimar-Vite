import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adaptiveSurahSegments,
  analyzeRecentPerformance,
  buildDailyBoxes,
  collectReadingItems,
  dailyCompletion,
  detectDifficultAyat,
  READING_DELAY_MS,
  resolvePlanDay,
  segmentLearnedSurah,
  suggestDailyAyahs,
  suggestPlanAdjustment,
  suggestReviewPriorities,
} from "../src/lib/hifz/daily.ts";
import {
  createPlan,
  defaultState,
  recordAttempt,
  updatePlan,
  pausePlan,
  deletePlan,
  dueReviewItems,
  planDays,
  computeStats,
} from "../src/lib/hifz/engine.ts";
import {
  occurrencesForSchedule,
  nextHifzOccurrences,
  planOccurrences,
  planStartReminderAt as notifyPlanStartAt,
} from "../src/lib/hifz/schedule.ts";
import {
  evaluateLive,
  evaluateSpoken,
  filterNonSpeechWords,
  isNonSpeechToken,
} from "../src/lib/hifz/tasmee.ts";
import { loadHifzState, saveHifzState } from "../src/lib/hifz/storage.ts";
import { addDaysKey, ayatInSurah, dateKey, unitsAyahKeys } from "../src/lib/hifz/quranMeta.ts";

const NOW = new Date("2026-12-24T09:00:00Z").getTime();
const TODAY = dateKey(NOW);

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const AYAT_112 = [
  { surah: 112, ayah: 1, global: 6222, text: "قُلْ هُوَ اللَّهُ أَحَدٌ" },
  { surah: 112, ayah: 2, global: 6223, text: "اللَّهُ الصَّمَدُ" },
  { surah: 112, ayah: 3, global: 6224, text: "لَمْ يَلِدْ وَلَمْ يُولَدْ" },
  { surah: 112, ayah: 4, global: 6225, text: "وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ" },
];

function markClean(state, surah, from, to, times = 2, at = NOW) {
  let next = state;
  for (let i = 0; i < times; i += 1) {
    next = recordAttempt(
      next,
      {
        units: [{ surah, from, to }],
        method: "written",
        kind: "test-clean",
        accuracy: 1,
        wordCount: (to - from + 1) * 4,
        errors: [],
      },
      at + i * 1000,
    );
  }
  return next;
}

test("سيناريو 1: مستخدم جديد بلا خطة — لا صناديق وهمية ونسبة 0 ثم خطة اليوم", () => {
  const state = defaultState(NOW);
  const boxes = buildDailyBoxes(state, null, NOW);
  assert.equal(boxes.newBox, null);
  assert.equal(boxes.surahBox, null);
  assert.equal(boxes.nearPastBox, null);
  assert.equal(boxes.farPastBox, null);
  assert.equal(boxes.readingBox, null);
  assert.equal(dailyCompletion(state, null, NOW).percent, 0);

  const created = createPlan(
    state,
    {
      kind: "surah",
      mode: "manual",
      surah: 112,
      fromAyah: 1,
      toAyah: 4,
      dailyAyahs: 2,
      startDate: TODAY,
      dailyMinutes: 20,
      studyDays: [0, 1, 2, 3, 4, 5, 6],
      sessionTime: "19:00",
    },
    NOW,
  );
  const plan = created.plan;
  assert.equal(plan.studyDays.length, 7);
  assert.equal(plan.sessionTime, "19:00");
  const after = buildDailyBoxes(created.state, plan, NOW);
  assert.ok(after.newBox);
  assert.equal(after.newBox.ayatCount, 2);
  assert.equal(dailyCompletion(created.state, plan, NOW).percent, 0);
  assert.equal(after.surahBox, null, "لا يوجد محفوظ كافٍ في السورة بعد");
  assert.equal(after.nearPastBox, null);
  assert.equal(after.farPastBox, null);
  assert.equal(after.readingBox, null, "لا توجد أخطاء بعد");
});

test("سيناريو 2: خطة جزء محدد فقط — لا تظهر صناديق السورة/الماضي دون حاجة", () => {
  let { state, plan } = createPlan(
    defaultState(NOW),
    { kind: "juz", mode: "manual", juz: 30, dailyAyahs: 3, startDate: TODAY, dailyMinutes: 20 },
    NOW,
  );
  // قبل البدء: يظهر الحفظ الجديد فقط
  const before = buildDailyBoxes(state, plan, NOW);
  assert.ok(before.newBox, "الحفظ الجديد يظهر دائمًا");
  assert.equal(before.newBox.surahs[0], 78);
  assert.equal(before.surahBox, null);
  assert.equal(before.nearPastBox, null);
  assert.equal(before.farPastBox, null);
  // حفظ بضع آيات من أول الجزء (سورة النبأ 78) يكمل مقرر اليوم
  state = markClean(state, 78, 1, 3, 2);
  const boxes = buildDailyBoxes(state, plan, NOW);
  assert.equal(boxes.newBox, null, "لا مقرر جديد متبقٍ اليوم");
  assert.equal(boxes.surahBox, null, "3 آيات من سورة من 40 آية لا تكفي لصندوق السورة");
  assert.equal(boxes.nearPastBox, null, "لم تُكمل سورة ولم تنتقل لسورة أخرى");
  assert.equal(boxes.farPastBox, null, "لا يوجد محفوظ متعدد السور");

  // بعد إكمال سورة قصيرة داخل الجزء (الفاتحة ليست في جزء 30؛ نستخدم سورة الناس 114)
  let s2 = markClean(state, 114, 1, 6, 2);
  // نجعل سورة الناس هي السورة الحالية بإكمال مقررات النبأ؟ نتحقق فقط من ظهور صندوق السورة عند كفاية المحفوظ
  const done = { ...s2, ayat: { ...s2.ayat } };
  const boxes2 = buildDailyBoxes(done, plan, NOW);
  // لا يظهر صندوق سورة الناس لأن سورة الحفظ الحالية هي النبأ (78)
  assert.equal(boxes2.surahBox, null);
  assert.equal(boxes2.farPastBox, null, "سورتان فقط بلا ضعف لا تكفيان للماضي البعيد");
});

test("سيناريو 3: حفظ آيات جديدة يوميًا — نسبة اليوم حقيقية وتتغير الصناديق", () => {
  let { state, plan } = createPlan(
    defaultState(NOW),
    { kind: "surah", mode: "manual", surah: 114, dailyAyahs: 3, startDate: TODAY, dailyMinutes: 15 },
    NOW,
  );
  const day1 = planDays(state, plan.id)[0];
  assert.deepEqual(unitsAyahKeys(day1.newUnits), ["114:1", "114:2", "114:3"]);
  assert.equal(dailyCompletion(state, plan, NOW).percent, 0);

  state = markClean(state, 114, 1, 3, 2);
  const afterDay = dailyCompletion(state, plan, NOW);
  assert.equal(afterDay.percent, 100);
  assert.equal(afterDay.done, 3);
  const boxes = buildDailyBoxes(state, plan, NOW);
  assert.equal(boxes.newBox, null, "لا مقرر جديد اليوم بعد إنجاز اليوم الأول");
  // سورة الناس 6 آيات: 3 محفوظة = 50% ≥ 100% من عتبة السور القصيرة (total<=10 -> threshold 6)؟ لا، العتبة = كامل السورة القصيرة
  assert.equal(boxes.surahBox, null, "السورة القصيرة تحتاج اكتمالها قبل صندوق السورة");
  assert.ok(dueReviewItems(state, NOW).length === 0, "المراجعة القادمة بعد يوم وليس فورًا");

  state = markClean(state, 114, 4, 6, 2);
  const full = buildDailyBoxes(state, plan, NOW);
  assert.ok(full.surahBox, "اكتملت سورة الناس فتظهر لمراجعتها وتثبيتها");
  assert.equal(full.surahBox.surahs[0], 114);
});

test("سيناريو 4: إنهاء سورة والانتقال لسورة أخرى — يظهر الماضي القريب", () => {
  let { state, plan } = createPlan(
    defaultState(NOW),
    { kind: "group", mode: "manual", surahs: [1, 114], dailyAyahs: 3, startDate: TODAY, dailyMinutes: 20 },
    NOW,
  );
  // المستخدم أنهى سورة الناس ثم ينتقل للحفظ الجديد في الفاتحة (مقرر اليوم)
  state = markClean(state, 114, 1, 6, 2, NOW - 86_400_000);
  const boxes = buildDailyBoxes(state, plan, NOW);
  assert.equal(boxes.newBox.surahs[0], 1);
  assert.ok(boxes.nearPastBox, "الماضي القريب يجب أن يظهر بعد إكمال سورة والانتقال لأخرى");
  assert.equal(boxes.nearPastBox.surahs[0], 114);
  assert.equal(boxes.nearPastBox.ayatCount, 6);
  assert.equal(boxes.surahBox, null, "لم يبدأ بعد حفظ آيات كافية في الفاتحة");
});

test("سيناريو 5: أكثر من سورتين محفوظتين — الماضي البعيد يختار مواضع بعيدة ويستبعد المكرر", () => {
  let { state, plan } = createPlan(
    defaultState(NOW),
    { kind: "group", mode: "manual", surahs: [1, 112, 113, 114], dailyAyahs: 3, startDate: TODAY, dailyMinutes: 20 },
    NOW,
  );
  state = markClean(state, 114, 1, 6, 2, NOW - 3 * 86_400_000);
  state = markClean(state, 113, 1, 5, 2, NOW - 2 * 86_400_000);
  state = markClean(state, 112, 1, 4, 2, NOW - 86_400_000);
  // نجعل مقرر اليوم في الفاتحة (تبدأ المجموعة بالفاتحة)
  const boxes = buildDailyBoxes(state, plan, NOW);
  assert.ok(boxes.newBox);
  assert.equal(boxes.newBox.surahs[0], 1);
  assert.ok(boxes.nearPastBox, "آخر سورة محفوظة تظهر في الماضي القريب");
  assert.equal(boxes.nearPastBox.surahs[0], 112);
  assert.ok(boxes.farPastBox, "مع 3 سور محفوظة يظهر الماضي البعيد");
  const nearKeys = new Set(unitsAyahKeys(boxes.nearPastBox.units));
  const farKeys = unitsAyahKeys(boxes.farPastBox.units);
  assert.ok(farKeys.length > 0);
  for (const key of farKeys) assert.equal(nearKeys.has(key), false, "لا تكرار بين القريب والبعيد");
});

test("سيناريو 6: تكرار الأخطاء في آيات — القراءة تنتظر المدة والاقتراحات حقيقية", () => {
  let state = defaultState(NOW);
  const err = [{ surah: 113, ayah: 1, word: 2, expected: "أعوذ", spoken: "اعوذ", kind: "substitution", certain: true }];
  state = recordAttempt(
    state,
    { units: [{ surah: 113, from: 1, to: 1 }], method: "voice", kind: "test-err", accuracy: 0.5, wordCount: 4, errors: err },
    NOW,
  );
  state = recordAttempt(
    state,
    { units: [{ surah: 113, from: 1, to: 1 }], method: "voice", kind: "test-err", accuracy: 0.5, wordCount: 4, errors: err },
    NOW + 1000,
  );
  const hard = detectDifficultAyat(state);
  assert.equal(hard[0].key, "113:1");
  assert.ok(hard[0].errors >= 2);
  const itemsNow = collectReadingItems(state, NOW + 1000);
  assert.equal(itemsNow[0].surah, 113);
  assert.equal(itemsNow[0].reason, "repeated");

  // قبل مرور المدة المناسبة لا يظهر صندوق القراءة
  const early = buildDailyBoxes(state, null, NOW + 1000);
  assert.equal(early.readingBox, null);
  // بعد مرور المدة يظهر
  const later = NOW + READING_DELAY_MS + 5000;
  const aged = buildDailyBoxes(state, null, later);
  assert.ok(aged.readingBox, "صندوق القراءة يظهر بعد مرور المدة");
  assert.ok(aged.readingBox.items.some((i) => i.surah === 113 && i.ayah === 1));

  // اقتراحات ذكية مستندة للأخطاء
  const priorities = suggestReviewPriorities(state, later, 5);
  assert.ok(priorities.length > 0);
  assert.ok(priorities.some((p) => p.surah === 113 && p.ayah === 1));
  const perf = analyzeRecentPerformance(state, NOW + 2000, 7);
  assert.ok(perf.avgErrorRate > 0.4 || perf.attempts === 2);
  const suggestion = suggestDailyAyahs(state, 30, 2, NOW + 2000);
  assert.ok(suggestion.ayahs >= 1);
});

test("سيناريو 7: البدء غدًا — جدولة الخطة وإشعار الموعد غدًا", () => {
  const tomorrow = addDaysKey(TODAY, 1);
  let { state, plan } = createPlan(
    defaultState(NOW),
    { kind: "surah", mode: "manual", surah: 112, dailyAyahs: 2, startDate: tomorrow, sessionTime: "06:30", studyDays: [6], dailyMinutes: 15 },
    NOW,
  );
  assert.equal(plan.startDate, tomorrow);
  const resolution = resolvePlanDay(state, plan, NOW);
  assert.equal(resolution.day, null, "لا تبدأ الجلسة اليوم عند اختيار البدء غدًا");
  assert.equal(resolution.isFuture, true);
  assert.equal(resolution.nextDay.date, tomorrow);
  const boxes = buildDailyBoxes(state, plan, NOW);
  assert.equal(boxes.newBox, null);
  assert.equal(boxes.resolution.isFuture, true);
  const comp = dailyCompletion(state, plan, NOW);
  assert.equal(comp.percent, 0);
  assert.equal(comp.upcoming, true);

  // موعد إشعار البدء = غدًا في الوقت المحدد (حتى لو لم يكن غدًا من أيام الدراسة المختارة)
  const expected = new Date(`${tomorrow}T06:30:00`).getTime();
  assert.equal(notifyPlanStartAt(plan, state.settings, NOW), expected);
  const occ = occurrencesForSchedule("06:30", plan.studyDays, tomorrow, NOW, 14);
  assert.equal(occ[0], expected, "يوم البدء يُجدول دائمًا");
  assert.ok(occ.length >= 1);
  const all = planOccurrences([plan], state.settings, NOW);
  assert.ok(all.includes(expected));

  // تعديل الخطة قبل بدئها يحافظ على تاريخ البدء غدًا
  state = updatePlan(state, plan.id, { dailyAyahs: 3, sessionTime: "07:00" }, NOW);
  const updated = state.plans[0];
  assert.equal(updated.startDate, tomorrow);
  assert.equal(updated.sessionTime, "07:00");
  assert.equal(planDays(state, plan.id)[0].date, tomorrow);
  assert.equal(notifyPlanStartAt(updated, state.settings, NOW), new Date(`${tomorrow}T07:00:00`).getTime());
});

test("سيناريو 8: إغلاق التطبيق أثناء الحفظ والعودة — الحالة محفوظة وتستأنف", () => {
  const storage = memoryStorage();
  const accountId = "guest-close-test";
  let { state, plan } = createPlan(loadHifzState(accountId, storage, NOW), { kind: "surah", mode: "manual", surah: 112, dailyAyahs: 2, startDate: TODAY }, NOW);
  // المستخدم أنهى آية واحدة فقط ثم أغلق التطبيق
  state = recordAttempt(
    state,
    {
      units: [{ surah: 112, from: 1, to: 1 }],
      method: "written",
      kind: "new-hifz-level2",
      planId: plan.id,
      dayId: planDays(state, plan.id)[0]?.id,
      accuracy: 1,
      wordCount: 4,
      errors: [],
      affectMastery: false,
    },
    NOW + 5000,
  );
  const partial = dailyCompletion(state, plan, NOW + 6000);
  assert.equal(partial.done, 0, "لا تُحتسب الآية محفوظة قبل المستوى النهائي");
  saveHifzState(accountId, state, storage);
  const reloaded = loadHifzState(accountId, storage, NOW + 10_000);
  assert.equal(reloaded.plans.length, 1);
  assert.equal(reloaded.plans[0].id, plan.id);
  assert.equal(reloaded.attempts.length, 1, "محاولة المستوى الثاني محفوظة");
  assert.ok(reloaded.errors.length === 0);
  const resumed = buildDailyBoxes(reloaded, reloaded.plans[0], NOW + 10_000);
  assert.ok(resumed.newBox, "مقرر اليوم يبقى للمتابعة بعد العودة");
  assert.equal(resumed.newBox.ayatCount, 2);
  // إيقاف مؤقت ثم استئناف يحفظ البيانات
  const paused = pausePlan(reloaded, plan.id, true, NOW + 11_000);
  assert.equal(paused.plans[0].status, "paused");
  const resumedPlan = pausePlan(paused, plan.id, false, NOW + 12_000);
  assert.equal(resumedPlan.plans[0].status, "active");
  assert.equal(resumedPlan.attempts.length, 1, "المحاولة محفوظة بعد الإيقاف والاستئناف");
  // الحذف الافتراضي يحذف الخطة فقط ويحافظ على سجل المحاولات
  const deleted = deletePlan(resumedPlan, plan.id, {}, NOW + 13_000);
  assert.equal(deleted.plans.length, 0);
  assert.equal(deleted.attempts.length, 1, "بيانات المستخدم لا تُفقد عند حذف الخطة");
});

test("سيناريو 9: دون إنترنت — المنطق كله محلي والتقييم لا يحتاج شبكة", () => {
  // لا نستدعي أي fetch: إنشاء الخطة، تقييم التسميع، الحفظ المحلي، الصناديق كلها تعمل محليًا.
  let state = defaultState(NOW);
  state = createPlan(state, { kind: "surah", mode: "manual", surah: 112, dailyAyahs: 4, startDate: TODAY }, NOW).state;
  const boxes = buildDailyBoxes(state, state.plans[0], NOW);
  assert.ok(boxes.newBox);
  const outcome = evaluateSpoken(AYAT_112, "قل هو الله أحد الله الصمد لم يلد ولم يولد ولم يكن له كفوا أحد".split(" ").map((text) => ({ text })));
  assert.equal(outcome.passed, true);
  assert.equal(outcome.errorRate, 0);
  const segs = adaptiveSurahSegments(state, 2, 1, 286);
  assert.equal(segs.length, 4, "السور الكبيرة تُقسم إلى أرباع/وحدات");
  assert.equal(segs[0].from, 1);
  assert.equal(segs[segs.length - 1].to, 286);
  for (let i = 1; i < segs.length; i += 1) assert.equal(segs[i].from, segs[i - 1].to + 1);
  // التقسيم يراعي الصعوبة: آية صعبة تُثقل وزنها فتُقصّر الوحدة التي تحتويها
  const hardState = {
    ...state,
    ayat: {
      ...state.ayat,
      "2:1": { key: "2:1", surah: 2, ayah: 1, status: "needs-review", attempts: 4, successCount: 0, failCount: 4, consecutiveSuccess: 0, consecutiveFail: 4, intervalDays: 1, ease: 1.4, stability: 0, difficulty: 1, needsReview: true, hard: true, reviewCount: 0 },
      "2:2": { key: "2:2", surah: 2, ayah: 2, status: "needs-review", attempts: 4, successCount: 0, failCount: 4, consecutiveSuccess: 0, consecutiveFail: 4, intervalDays: 1, ease: 1.4, stability: 0, difficulty: 1, needsReview: true, hard: true, reviewCount: 0 },
    },
  };
  const weighted = adaptiveSurahSegments(hardState, 2, 1, 20, 2);
  assert.equal(weighted.length, 2);
  assert.ok(weighted[0].to <= 10, "الوحدة الأولى القصيرة تغطي الآيات الصعبة");
});

test("التسميع: الأصوات غير الكلامية لا تُحتسب خطأً ولا تقدمًا", () => {
  for (const filler of ["آه", "اه", "ههه", "همهمة", "همم", "امم", "اااه", "ممم"]) {
    assert.equal(isNonSpeechToken(filler), true, `${filler} صوت غير كلامي`);
  }
  for (const word of ["قل", "الله", "أحد", "الصمد", "ن", "ق"]) {
    assert.equal(isNonSpeechToken(word), false, `${word} كلمة قرآنية لا تُستبعد`);
  }
  const spoken = "آه قل هو ههه الله أحد همهمة".split(" ").map((text) => ({ text, confidence: 0.9 }));
  const filtered = filterNonSpeechWords(spoken, AYAT_112);
  assert.deepEqual(filtered.map((w) => w.text), ["قل", "هو", "الله", "أحد"]);
  const clean = evaluateSpoken(AYAT_112.slice(0, 1), filtered.slice(0, 4).map((w) => w));
  assert.equal(clean.errors.length, 0);
  assert.equal(clean.errorRate, 0);
  assert.equal(clean.passed, true);

  // أصوات فقط: لا تقدم ولا خطأ
  const onlyFillers = "آه ههه همهمة آآه".split(" ").map((text) => ({ text, confidence: 0.8 }));
  const live = evaluateLive(AYAT_112.slice(0, 1), onlyFillers);
  assert.equal(live.wrong.length, 0);
  assert.equal(live.tokens.length, 0);
  assert.equal(live.words.every((w) => w.state === "pending"), true);

  // التسميع المباشر: الكلمة الخاطئة تُعلَّم والبقية تبقى مخفية تدريجيًا
  const live2 = evaluateLive(AYAT_112.slice(0, 1), "قل هو الرحمن".split(" ").map((text) => ({ text })));
  assert.equal(live2.words[0].state, "ok");
  assert.equal(live2.words[1].state, "ok");
  assert.equal(live2.words[2].state, "wrong");
  assert.equal(live2.words[3].state, "pending");
  assert.equal(live2.wrong[0].expected, "اللَّهُ");
});

test("المساعد الذكي: اقتراح المقدار وتعديل الخطة حسب الأداء الحقيقي", () => {
  let state = defaultState(NOW);
  const created = createPlan(state, { kind: "surah", mode: "manual", surah: 114, dailyAyahs: 6, startDate: TODAY }, NOW);
  state = created.state;
  let strongState = state;
  for (let i = 0; i < 3; i += 1) {
    strongState = recordAttempt(
      strongState,
      { units: [{ surah: 114, from: 1, to: 6 }], method: "written", kind: "test", accuracy: 1, wordCount: 20, errors: [] },
      NOW - 10_000 + i * 1000,
    );
  }
  const successful = suggestPlanAdjustment(strongState, created.plan, NOW);
  assert.equal(successful.direction, "increase");
  assert.ok(successful.suggestedDaily > created.plan.dailyAyahs);
  // أخطاء متكررة → خفض المقدار
  const err = [
    { surah: 114, ayah: 1, expected: "قل", spoken: "قال", kind: "substitution", certain: true },
    { surah: 114, ayah: 2, expected: "الصمد", spoken: "الصامد", kind: "substitution", certain: true },
  ];
  let weak = state;
  for (let i = 0; i < 3; i += 1) {
    weak = recordAttempt(weak, { units: [{ surah: 114, from: 1, to: 2 }], method: "voice", kind: "test", accuracy: 0.4, wordCount: 4, errors: err }, NOW + i * 1000);
  }
  const adjust = suggestPlanAdjustment(weak, created.plan, NOW + 5000);
  assert.equal(adjust.direction, "reduce");
  assert.ok(adjust.suggestedDaily < created.plan.dailyAyahs);
  const sug = suggestDailyAyahs(weak, 30, 2, NOW + 5000);
  assert.ok(sug.ayahs >= 1);
  // تقرير إحصائي حقيقي
  const stats = computeStats(weak, NOW + 5000);
  assert.ok(stats.hardCount >= 1);
  // قِطَع السورة المحفوظة
  const segs = segmentLearnedSurah(weak, 114);
  assert.ok(segs.length >= 1);
  assert.equal(segs.flat().reduce((sum, u) => sum + (u.to - u.from + 1), 0), 2);
  assert.equal(segs.flat().length >= 1, true);
  // العتبات والإشعارات العامة
  assert.ok(nextHifzOccurrences({ dailyTime: "19:00", weekdays: [0, 1, 2, 3, 4, 5, 6] }, NOW, 3).length === 3);
  assert.equal(ayatInSurah(114), 6);
});
