const url = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const key = process.env.ANON;
const post = async (fn, body) => {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch { /* ignore */ }
  return { status: r.status, body: j, text: r.status >= 400 ? text.slice(0, 300) : undefined };
};
const guest = async (name) => {
  const g = await post("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name, avatar: "star", device: name + Math.random().toString(16).slice(2, 10) } });
  if (g.status >= 400) throw new Error(`guest ${name}: ${g.status} ${g.text}`);
  return g.body.token;
};
const q = (i, type, prompt, options, answer) => ({ id: "t" + i, category: "quran", difficulty: 2, type, prompt, options, answer, explanation: "شرح", reference: "مرجع" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tokenA = await guest("اختبار أ");
const tokenB = await guest("اختبار ب");
const questions = [0, 1, 2].map((i) => q(i, "mcq", "سؤال اختبار " + i, ["أ", "ب"], "أ"));

const createA = await post("thimar_arena_api", { p_token: tokenA, p_op: "create", p_data: { mode: "public", name: "أ", avatar: "star", config: { capacity: 6, count: 3, timer: 10 }, questions } });
if (createA.status >= 400) { console.log("create A", createA.status, createA.text); process.exit(1); }
const code = createA.body.room.code;
console.log("public capacity stored:", createA.body.room.config.capacity, "| status:", createA.body.room.status, "| players:", createA.body.players.length);

const createB = await post("thimar_arena_api", { p_token: tokenB, p_op: "create", p_data: { mode: "public", name: "ب", avatar: "moon", config: { capacity: 6, count: 3, timer: 10 }, questions } });
console.log("join via matchmaking:", createB.status, "| same room:", createB.status < 400 && createB.body.room.code === code, "| status:", createB.status < 400 ? createB.body.room.status : "-", "| players:", createB.status < 400 ? createB.body.players.length : "-");

const startBoth = await post("thimar_arena_api", { p_token: tokenA, p_op: "start", p_data: { code } });
console.log("start with 2 humans:", startBoth.status, "| status:", startBoth.status < 400 ? startBoth.body.room.status : "-", "| players:", startBoth.status < 400 ? startBoth.body.players.length : startBoth.text);

await post("thimar_arena_api", { p_token: tokenA, p_op: "answer", p_data: { code, index: 0, choice: "أ", elapsedMs: 1000 } });
await post("thimar_arena_api", { p_token: tokenB, p_op: "answer", p_data: { code, index: 0, choice: "أ", elapsedMs: 1500 } });
const revealed = await post("thimar_arena_api", { p_token: tokenA, p_op: "state", p_data: { code } });
console.log("revealed after both answered:", revealed.body.room.revealed, "| results:", JSON.stringify(revealed.body.room.results.map((r) => ({ c: r.correct, p: r.points }))));
await post("thimar_arena_api", { p_token: tokenA, p_op: "leave", p_data: { code } });
await post("thimar_arena_api", { p_token: tokenB, p_op: "leave", p_data: { code } });

const tokenC = await guest("اختبار ج");
const createC = await post("thimar_arena_api", { p_token: tokenC, p_op: "create", p_data: { mode: "public", name: "ج", avatar: "star", config: { capacity: 6, count: 2, timer: 10 }, questions } });
if (createC.status >= 400) { console.log("create C", createC.status, createC.text); process.exit(1); }
const codeC = createC.body.room.code;
const startAi = await post("thimar_arena_api", { p_token: tokenC, p_op: "start", p_data: { code: codeC, ai: true } });
console.log("start solo with AI:", startAi.status, "| status:", startAi.status < 400 ? startAi.body.room.status : "-", "| players:", startAi.status < 400 ? startAi.body.players.map((p) => p.name).join(" + ") : startAi.text);
await post("thimar_arena_api", { p_token: tokenC, p_op: "answer", p_data: { code: codeC, index: 0, choice: "أ", elapsedMs: 800 } });
await sleep(11500);
const aiState = await post("thimar_arena_api", { p_token: tokenC, p_op: "state", p_data: { code: codeC } });
console.log("AI reveal:", aiState.body.room.revealed, "| AI answered:", aiState.body.room.results.filter((r) => r.answered).length, "/", aiState.body.room.results.length, "| scores:", aiState.body.room.players.map((p) => p.score).join(","));
await post("thimar_arena_api", { p_token: tokenC, p_op: "leave", p_data: { code: codeC } });

const tokenD = await guest("اختبار د");
const writeQuestions = [q(0, "write", "اكتب اسم السورة التي وردت فيها: «بسم الله»", [], "الْبَقَرَة")];
const createD = await post("thimar_arena_api", { p_token: tokenD, p_op: "create", p_data: { mode: "public", name: "د", avatar: "star", config: { capacity: 6, count: 1, timer: 10 }, questions: writeQuestions } });
const codeD = createD.body.room.code;
await post("thimar_arena_api", { p_token: tokenD, p_op: "start", p_data: { code: codeD, ai: true } });
const typed = await post("thimar_arena_api", { p_token: tokenD, p_op: "answer", p_data: { code: codeD, index: 0, choice: "البقره", elapsedMs: 900 } });
console.log("write answer submit:", typed.status);
await sleep(11500);
const writeState = await post("thimar_arena_api", { p_token: tokenD, p_op: "state", p_data: { code: codeD } });
const mine = writeState.body.room.results.find((r) => r.name === "د");
console.log("write normalized grading:", mine ? mine.correct : "missing", "| points:", mine ? mine.points : "-");
await post("thimar_arena_api", { p_token: tokenD, p_op: "leave", p_data: { code: codeD } });
