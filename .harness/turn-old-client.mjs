import fs from "node:fs";
const api = fs.readFileSync("src/lib/api.ts","utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup="https://jbsvmpiwdwowizzfzlqr.supabase.co";
const l=await fetch(`${sup}/functions/v1/thimar-session`,{method:"POST",headers:{"Content-Type":"application/json",apikey:anon,Authorization:`Bearer ${anon}`},body:JSON.stringify({username:"qa1113twssha",password:"Qa1113pass!"})});
const {token}=await l.json();
// exactly what the shipped 1.11.13 client sends: session token in Authorization, no X-Session-Token
const r=await fetch(`${sup}/functions/v1/thimar-turn`,{headers:{apikey:anon,Authorization:`Bearer ${token}`}});
console.log("shipped-client GET:", r.status, (await r.text()).slice(0,200));
// and what the worker /api/turn does for the shipped client
const w=await fetch("https://thimar.freebuff.page/api/turn",{headers:{apikey:anon,Authorization:`Bearer ${token}`}});
console.log("worker /api/turn shipped-client:", w.status, (await w.text()).slice(0,160));
const w2=await fetch("https://thimar.freebuff.page/api/turn",{headers:{apikey:anon,Authorization:`Bearer ${anon}`,"X-Session-Token":token}});
console.log("worker /api/turn fixed-client:", w2.status, (await w2.text()).slice(0,160));
