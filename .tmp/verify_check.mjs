import { readFileSync, readdirSync } from "node:fs";
const f = readdirSync("dist/assets").find((n) => /^index-.*\.js$/.test(n));
const js = readFileSync(`dist/assets/${f}`, "utf8");
const url = js.match(/https:\/\/[a-z0-9]+\.supabase\.co/)?.[0];
const key = js.match(/eyJ[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{20,}/)?.[0];
const call = async (fn, body) => {
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  const text = await res.text();
  return res.ok ? JSON.parse(text) : { error: `${res.status} ${text.slice(0, 200)}` };
};
const guest = await call("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "متحقق" } });
const q = (await call("thimar_quran_bank_batch", { p_token: guest.token, p_level: 6, p_limit: 1, p_random: false, p_surah: 18 })).questions[0];
const wrong = await call("thimar_quran_bank_check", { p_token: guest.token, p_question_id: q.id, p_answer: "إجابة خاطئة تمامًا" });
const legacyWrong = await call("thimar_quran_bank_check", { p_token: guest.token, p_question_id: "qbank:1", p_answer: "إجابة خاطئة تمامًا" });
console.log({ wrong, legacyWrong });
