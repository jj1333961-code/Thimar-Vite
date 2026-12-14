const url = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const key = process.env.ANON;
if (!key) { console.log("no anon"); process.exit(1); }
const post = async (fn, body) => {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text: r.status >= 400 ? text.slice(0, 300) : undefined };
};
const device = "repro" + Math.random().toString(16).slice(2, 10);
const g = await post("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "تجربة", avatar: "star", device } });
console.log("guest", g.status, g.text || "");
if (g.status >= 400) process.exit(0);
const token = g.body.token;
console.log("guest ok, token length", String(token).length);
const qs = Array.from({ length: 7 }, (_, i) => ({ id: "q" + i, category: "quran", difficulty: 2, type: "mcq", prompt: "سؤال تجربة " + i, options: ["أ", "ب"], answer: "أ", explanation: "شرح", reference: "مرجع" }));
const c = await post("thimar_arena_api", { p_token: token, p_op: "create", p_data: { mode: "public", name: "تجربة", avatar: "star", config: { capacity: 6, count: 7, timer: 20 }, questions: qs } });
console.log("create", c.status, c.text || "");
if (c.status < 400) {
  const code = c.body.room.code;
  console.log("room", code, "players", c.body.players.length);
  const s = await post("thimar_arena_api", { p_token: token, p_op: "state", p_data: { code } });
  console.log("state", s.status, s.text || "");
  const p = await post("thimar_arena_progress", { p_token: token, p_code: code });
  console.log("progress", p.status, p.text || "");
  const st = await post("thimar_arena_api", { p_token: token, p_op: "start", p_data: { code, ai: true } });
  console.log("start-ai", st.status, st.text || "");
  const l = await post("thimar_arena_api", { p_token: token, p_op: "leave", p_data: { code } });
  console.log("leave", l.status, l.text || "");
}
