import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DUEL_LOG_LIMIT,
  DUEL_REVIEW_LIMIT,
  saveDuelProfileToStorage,
  trimDuelLog,
  PROFILE_PREFIX,
} from "../src/lib/duelLog.ts";

function reviewOf(count) {
  return Array.from({ length: count }, (_, index) => ({
    prompt: `سؤال رقم ${index} في مراجعة طويلة تتكرر لتقيس حجم التخزين ${"آية ".repeat(20)}`,
    choice: "إجابة اللاعب التي اختارها من الخيارات المتاحة",
    answer: "الإجابة الصحيحة النصية الكاملة للسؤال",
    reference: `سورة البقرة · الآية ${index + 1}`,
    correct: index % 2 === 0,
  }));
}

function matchAt(position) {
  return {
    at: 1700000000000 + position,
    mode: "online",
    place: 1,
    players: 2,
    correct: 40,
    total: 50,
    rating: 1200,
    rated: true,
    opponent: "بوت تجريبي",
    review: reviewOf(50),
  };
}

function quotaStorage(limit) {
  const data = new Map();
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => {
      if (String(value).length > limit) throw new Error("QuotaExceededError");
      data.set(key, String(value));
    },
  };
}

test("only the newest 20 matches keep a review, older matches stay as summaries", () => {
  const log = Array.from({ length: DUEL_LOG_LIMIT }, (_, index) => matchAt(index));
  const trimmed = trimDuelLog(log);
  assert.equal(trimmed.length, 1000);
  for (let index = 0; index < 20; index += 1) {
    assert.equal(trimmed[index].review.length, 50);
  }
  for (let index = DUEL_REVIEW_LIMIT; index < trimmed.length; index += 1) {
    assert.equal("review" in trimmed[index], false);
    assert.equal(trimmed[index].place, 1);
  }
});

test("saving 1000 matches succeeds when the review is limited to 20 matches", () => {
  const profile = {
    rating: 1250,
    wins: 600,
    matches: 1000,
    phraseCursor: 0,
    phraseOrder: [0],
    log: Array.from({ length: 1000 }, (_, index) => matchAt(index)),
  };
  const untrimmed = JSON.stringify(profile);
  const storage = quotaStorage(1_000_000);
  assert.ok(untrimmed.length > 1_000_000, "test data must exceed the quota before trimming");
  assert.equal(saveDuelProfileToStorage(storage, "acc-1", profile), true);
  const raw = storage.getItem(PROFILE_PREFIX + "acc-1");
  assert.ok(raw);
  assert.ok(raw.length < 1_000_000);
  const saved = JSON.parse(raw);
  assert.equal(saved.log.length, 1000);
  assert.equal(saved.rating, 1250);
  assert.equal(saved.log.filter((match) => match.review).length, 20);
});
