import { readFileSync, readdirSync } from "node:fs";
const f = readdirSync("dist/assets").find((n) => /^index-.*\.js$/.test(n));
const js = readFileSync(`dist/assets/${f}`, "utf8");
const url = js.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0];
const key = js.match(/eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}/)?.[0];
if (!url || !key) throw new Error("missing client config");
const call = async (fn, body) => {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) return { error: `${res.status} ${text.slice(0, 160)}` };
  return { data: JSON.parse(text) };
};
const out = {};
out.render = await call("thimar_quran_bank_render", { p_slot: 12000001 });
out.legacy = await call("thimar_quran_bank_render", { p_slot: 1 });
out.batch = await call("thimar_quran_bank_batch", { p_token: "verify-anon", p_level: 6, p_limit: 3, p_random: false, p_surah: 18 });
out.batchChunk = await call("thimar_quran_bank_batch", { p_token: "verify-anon", p_limit: 2, p_random: true, p_surah: 112 });
out.total = await call("thimar_quran_bank_total", {});
out.surah = await call("thimar_quran_bank_surah_total", { p_surah: 112 });
const first = out.render.data;
const batch = out.batch.data;
console.log({
  render: first && { surah: first.surah_number, level: first.difficulty, hasAnswer: "correct_answer" in first, prompt: String(first.prompt).slice(0, 24) },
  legacy: out.legacy.data && { prompt: String(out.legacy.data.prompt).slice(0, 24), hasAnswer: "correct_answer" in out.legacy.data },
  batch: batch && { count: batch.questions?.length, surahs: [...new Set((batch.questions ?? []).map((q) => q.surah_number))], leaks: (batch.questions ?? []).some((q) => "correct_answer" in q) },
  batchChunkLevel: out.batchChunk.data?.level,
  total: out.total.data ?? out.total.error,
  surah: out.surah.data ?? out.surah.error,
});
