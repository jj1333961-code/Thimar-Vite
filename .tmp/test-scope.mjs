const URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
async function rpc(fn, params) { const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:{"Content-Type":"application/json",apikey:ANON,Authorization:`Bearer ${ANON}`}, body: JSON.stringify(params) }); const t = await res.text(); let j; try{j=JSON.parse(t);}catch{j=t;} if(!res.ok) throw new Error(`${fn} ${res.status}: ${t}`); return j; }
const g = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "scopeTester", avatar: "star", device: "devScope" } });
const cfg = { categories:["quran","islamic"], difficulty:"beginner", count:20, timer:15, capacity:4, special:false, quranScope: { kind:"surah", surahs:[1] } };
const room = await rpc("thimar_arena_api", { p_token: g.token, p_op: "create", p_data: { mode:"private", name:"scopeTester", avatar:"star", config: cfg, useBank: true } });
const roomId = room.room.id;
console.log("ROOM ID:", roomId);
console.log("SCOPE TEST DONE");
