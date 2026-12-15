const URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
async function rpc(fn, params) { const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:{"Content-Type":"application/json",apikey:ANON,Authorization:`Bearer ${ANON}`}, body: JSON.stringify(params) }); const t = await res.text(); let j; try{j=JSON.parse(t);}catch{j=t;} if(!res.ok) throw new Error(`${fn} ${res.status}: ${t}`); return j; }
const gA = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "scA", avatar: "star", device: "devA2" } });
const gB = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "scB", avatar: "star", device: "devB2" } });
const cfg = { categories:["islamic"], difficulty:"beginner", count:3, timer:15, capacity:4, special:false };
const q = [{id:"q1",category:"islamic",difficulty:1,type:"mcq",prompt:"سؤال",options:["a","b"],answer:"a",explanation:"شرح",reference:"مرجع"}];
const roomA = await rpc("thimar_arena_api", { p_token: gA.token, p_op: "create", p_data: { mode:"private", name:"scA", avatar:"star", config: cfg, questions: q } });
const code = roomA.room.code;
await rpc("thimar_arena_api", { p_token: gB.token, p_op: "join", p_data: { code, name:"scB", avatar:"star" } });
// ready both
await rpc("thimar_arena_api", { p_token: gA.token, p_op: "ready", p_data: { code, ready:true } });
const st = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "ready", p_data: { code, ready:true } });
console.log("Match status:", st.room.status);
// answer by A (correct) and B (wrong)
const a1 = await rpc("thimar_arena_api", { p_token: gA.token, p_op: "answer", p_data: { code, index:0, choice:"a", elapsedMs:1000 } });
const b1 = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "answer", p_data: { code, index:0, choice:"b", elapsedMs:1000 } });
console.log("A answered, revealed:", a1.room.revealed);
// duplicate answer prevention
try { await rpc("thimar_arena_api", { p_token: gA.token, p_op: "answer", p_data: { code, index:0, choice:"a", elapsedMs:1000 } }); console.log("DUP TEST: FAIL"); }
catch (e) { console.log("Duplicate answer rejected:", e.message.includes("DUPLICATE") ? "PASS" : e.message); }
console.log("SCORE TEST DONE");
