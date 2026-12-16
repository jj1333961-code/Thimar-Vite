import { readFileSync, readdirSync } from "node:fs";
const f = readdirSync("dist/assets").find((n) => /^index-.*\.js$/.test(n));
const js = readFileSync(`dist/assets/${f}`, "utf8");
const url = js.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0];
const key = js.match(/eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}/)?.[0];
const call = async (fn, body) => {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return res.ok ? JSON.parse(text) : { error: `${res.status} ${text.slice(0, 140)}` };
};
const guest = await call("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "متحقق" } });
const token = guest.token;
const batch = await call("thimar_quran_bank_batch", { p_token: token, p_level: 6, p_limit: 3, p_random: false, p_surah: 18 });
const chunk = await call("thimar_quran_bank_batch", { p_token: token, p_limit: 2, p_random: true, p_surah: 112 });
const total = await call("thimar_quran_bank_total", {});
const surah = await call("thimar_quran_bank_surah_total", { p_surah: 112 });
const first = await call("thimar_quran_bank_render", { p_slot: 12000001 });
const perSurahQuestion = batch.questions?.[0];
const checked = perSurahQuestion
  ? await call("thimar_quran_bank_check", { p_token: token, p_question_id: perSurahQuestion.id, p_answer: "\u0000-wrong-answer" })
  : null;
console.log({
  guest: Boolean(token),
  batch: batch.error ?? { count: batch.questions?.length, surahs: [...new Set((batch.questions ?? []).map((q) => q.surah_number))], leaks: (batch.questions ?? []).some((q) => "correct_answer" in q) },
  chunk: chunk.error ?? { level: chunk.level, region: chunk.region, count: chunk.questions?.length },
  total: total.error ?? { total: total.total, perSurahLevel: total.perSurah?.perLevel, materialized: total.materialized },
  surah: surah.error ?? { startSlot: surah.startSlot, verses: surah.verses, perLevel: surah.perLevel },
  render: first.error ?? { surah: first.surah_number, level: first.difficulty, leaked: "correct_answer" in first },
  wrongAnswerRated: checked?.correct,
});
