const URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
async function rpc(fn, params) { const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:{"Content-Type":"application/json",apikey:ANON,Authorization:`Bearer ${ANON}`}, body: JSON.stringify(params) }); const t = await res.text(); let j; try{j=JSON.parse(t);}catch{j=t;} if(!res.ok) throw new Error(`${fn} ${res.status}: ${t}`); return j; }
const gA = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "rcA", avatar: "star", device: "rcA" } });
const gB = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "rcB", avatar: "star", device: "rcB" } });
const q = [{id:"r1",category:"islamic",difficulty:1,type:"mcq",prompt:"سؤال إعادة",options:["a","b"],answer:"a",explanation:"e",reference:"r"}];
const cfg = { categories:["islamic"], difficulty:"beginner", count:1, timer:30, capacity:4, special:false };
const roomA = await rpc("thimar_arena_api", { p_token: gA.token, p_op: "create", p_data: { mode:"private", name:"rcA", avatar:"star", config: cfg, questions: q } });
const code = roomA.room.code;
await rpc("thimar_arena_api", { p_token: gB.token, p_op: "join", p_data: { code, name:"rcB", avatar:"star" } });
await rpc("thimar_arena_api", { p_token: gA.token, p_op: "ready", p_data: { code, ready:true } });
await rpc("thimar_arena_api", { p_token: gB.token, p_op: "ready", p_data: { code, ready:true } });
// A answers
await rpc("thimar_arena_api", { p_token: gA.token, p_op: "answer", p_data: { code, index:0, choice:"a", elapsedMs:500 } });
// Reconnect: B calls state with same token
const st = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "state", p_data: { code } });
console.log("Reconnect state status:", st.room.status, "revealed:", st.room.revealed);
// Duplicate answer after reconnect by A
try { await rpc("thimar_arena_api", { p_token: gA.token, p_op: "answer", p_data: { code, index:0, choice:"a", elapsedMs:500 } }); console.log("DUP: FAIL"); }
catch (e) { console.log("Duplicate answer rejected after reconnect:", e.message); }
console.log("RECONNECT TEST DONE");
