const URL = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODY0NDU2NzksImV4cCI6MjEwMjAyMTY3OX0.CPq3jBruh47_ZS8i_W7FKs_dRWynrQi2znSTzHMJEQk";
async function rpc(fn, params) {
  const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:{"Content-Type":"application/json",apikey:ANON,Authorization:`Bearer ${ANON}`}, body: JSON.stringify(params) });
  const t = await res.text(); let j; try{j=JSON.parse(t);}catch{j=t;} if(!res.ok) throw new Error(`${fn} ${res.status}: ${t}`); return j;
}
const g = await rpc("thimar_arena_guest", { p_token: null, p_op: "start", p_data: { name: "scaler", avatar: "star", device: "devS-0000000000000000" } });
const p1 = await rpc("thimar_arena_question_batch", { p_token: g.token, p_category: null, p_difficulty: null, p_limit: 10, p_offset: 0 });
const p2 = await rpc("thimar_arena_question_batch", { p_token: g.token, p_category: null, p_difficulty: null, p_limit: 10, p_offset: 10 });
console.log("page1:", p1.questions.length, "page2:", p2.questions.length, "no overlap:", p1.questions[0].id !== p2.questions[0].id);
const isl = await rpc("thimar_arena_question_batch", { p_token: g.token, p_category: "islamic", p_difficulty: null, p_limit: 5, p_offset: 0 });
console.log("category filter islamic:", isl.questions.length, "all islamic:", isl.questions.every(q=>q.category==="islamic"));
const d2 = await rpc("thimar_arena_question_batch", { p_token: g.token, p_category: null, p_difficulty: 2, p_limit: 5, p_offset: 0 });
console.log("difficulty filter 2:", d2.questions.length, "all diff 2:", d2.questions.every(q=>q.difficulty===2));
const c = await rpc("thimar_arena_question_counts", { p_token: g.token });
console.log("counts:", JSON.stringify(c));
const dup = await rpc("thimar_arena_question_insert", { p_token: g.token, p_questions: [{ category:"islamic", difficulty:1, qtype:"mcq", prompt:"كم عدد أركان الإسلام؟", options:["ثلاثة","أربعة","خمسة","ستة"], answer:"خمسة", explanation:"x", reference:"r", source_kind:"curated", source_ref:"test", tags:[] }] });
console.log("duplicate insert result:", JSON.stringify(dup));
