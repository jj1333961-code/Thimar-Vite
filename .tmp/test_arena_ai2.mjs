const url = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const key = process.env.ANON;
const post = async (fn, body) => {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text: r.status >= 400 ? text.slice(0, 300) : undefined };
};
const guest = async (name) => {
  const g = await post("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name, avatar: "star", device: name + Math.random().toString(16).slice(2, 10) } });
  if (g.status >= 400) throw new Error(g.text); return g.body.token;
};
const q = (i, type, prompt, options, answer) => ({ id: "t" + i, category: "quran", difficulty: 2, type, prompt, options, answer, explanation: "شرح", reference: "مرجع" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = await guest("اختبار ج٢");
const questions = [0, 1].map((i) => q(i, "mcq", "سؤال AI " + i, ["أ", "ب"], "أ"));
const c = await post("thimar_arena_api", { p_token: token, p_op: "create", p_data: { mode: "public", name: "ج٢", avatar: "star", config: { capacity: 6, count: 2, timer: 10 }, questions } });
const code = c.body.room.code;
console.log("create", c.status, code);
const st = await post("thimar_arena_api", { p_token: token, p_op: "start", p_data: { code, ai: true } });
console.log("start", st.status, st.body?.room?.status, st.text || "");
const a = await post("thimar_arena_api", { p_token: token, p_op: "answer", p_data: { code, index: 0, choice: "أ", elapsedMs: 800 } });
console.log("answer", a.status, a.text || "");
await sleep(11500);
const s = await post("thimar_arena_api", { p_token: token, p_op: "state", p_data: { code } });
console.log("state", s.status, s.text || "", "| revealed:", s.body?.room?.revealed, "| idx:", s.body?.room?.index, "| results:", JSON.stringify((s.body?.room?.results || []).map((r) => ({ n: r.name, a: r.answered, c: r.correct, p: r.points }))), "| scores:", (s.body?.room?.players || []).map((p) => p.score).join(","));
await post("thimar_arena_api", { p_token: token, p_op: "leave", p_data: { code } });

const token2 = await guest("اختبار د٢");
const writeQs = [q(0, "write", "اكتب اسم السورة: «بسم الله»", [], "الْبَقَرَة")];
const c2 = await post("thimar_arena_api", { p_token: token2, p_op: "create", p_data: { mode: "public", name: "د٢", avatar: "star", config: { capacity: 6, count: 1, timer: 10 }, questions: writeQs } });
const code2 = c2.body.room.code;
const s2 = await post("thimar_arena_api", { p_token: token2, p_op: "start", p_data: { code: code2, ai: true } });
console.log("write start", s2.status, s2.text || "");
const a2 = await post("thimar_arena_api", { p_token: token2, p_op: "answer", p_data: { code: code2, index: 0, choice: "البقره", elapsedMs: 900 } });
console.log("write answer", a2.status, a2.text || "");
await sleep(11500);
const w = await post("thimar_arena_api", { p_token: token2, p_op: "state", p_data: { code: code2 } });
const mine = w.body?.room?.results?.find((r) => r.name === "د٢");
console.log("write state", w.status, w.text || "", "| correct:", mine?.correct, "| points:", mine?.points);
await post("thimar_arena_api", { p_token: token2, p_op: "leave", p_data: { code: code2 } });
