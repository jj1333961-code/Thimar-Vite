const URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
async function rpc(fn, params) {
  const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:{"Content-Type":"application/json",apikey:ANON,Authorization:`Bearer ${ANON}`}, body: JSON.stringify(params) });
  const t = await res.text(); let j; try{j=JSON.parse(t);}catch{j=t;} if(!res.ok) throw new Error(`${fn} ${res.status}: ${t}`); return j;
}
async function guest(name, dev) {
  const g = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name, avatar: "star", device: dev } });
  return g;
}
const gA = await guest("testerA", "devA-" + Math.random().toString(36).slice(2));
const gB = await guest("testerB", "devB-" + Math.random().toString(36).slice(2));
console.log("Guest A:", gA.id, "Guest B:", gB.id);

// Private room flow
const cfg = { categories:["islamic"], difficulty:"beginner", count:3, timer:15, capacity:4, special:false };
const roomA = await rpc("thimar_arena_api", { p_token: gA.token, p_op: "create", p_data: { mode:"private", name:"testerA", avatar:"star", config: cfg, questions:[{id:"q1",category:"islamic",difficulty:1,type:"mcq",prompt:"سؤال تجريبي",options:["a","b"],answer:"a",explanation:"شرح",reference:"مرجع"}] } });
console.log("Private room created:", roomA.room.code);
const code = roomA.room.code;
const roomB = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "join", p_data: { code, name:"testerB", avatar:"star" } });
console.log("Guest B joined. Players:", roomB.players.length);
console.log("Same questions:", roomA.room.total === roomB.room.total);

// Invalid code test
try { await rpc("thimar_arena_api", { p_token: gB.token, p_op: "join", p_data: { code:"ZZZZZZ", name:"x", avatar:"star" } }); console.log("INVALID CODE TEST: FAIL (no error)"); }
catch (e) { console.log("Invalid code rejected:", e.message.includes("ROOM_NOT_FOUND") ? "PASS" : e.message); }

// Duplicate join
const roomB2 = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "join", p_data: { code, name:"testerB", avatar:"star" } });
console.log("Duplicate join ok, players:", roomB2.players.length);

// Public matchmaking: create public room by A, B joins via public search
const pubA = await rpc("thimar_arena_api", { p_token: gA.token, p_op: "create", p_data: { mode:"public", name:"testerA", avatar:"star", config: cfg, questions:[{id:"q2",category:"islamic",difficulty:1,type:"mcq",prompt:"سؤال عام",options:["x","y"],answer:"x",explanation:"شرح",reference:"مرجع"}] } });
console.log("Public room:", pubA.room.code, "mode:", pubA.room.mode);
// B creates another public -> should join existing if waiting
const pubB = await rpc("thimar_arena_api", { p_token: gB.token, p_op: "create", p_data: { mode:"public", name:"testerB", avatar:"star", config: cfg, questions:[{id:"q2",category:"islamic",difficulty:1,type:"mcq",prompt:"سؤال عام",options:["x","y"],answer:"x",explanation:"شرح",reference:"مرجع"}] } });
console.log("B public result code:", pubB.room.code, "players:", pubB.players.length, "same room:", pubB.room.code === pubA.room.code);

