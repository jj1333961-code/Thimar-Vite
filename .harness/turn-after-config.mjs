import fs from "node:fs";
const api = fs.readFileSync("src/lib/api.ts","utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup="https://jbsvmpiwdwowizzfzlqr.supabase.co";
const l=await fetch(`${sup}/functions/v1/thimar-session`,{method:"POST",headers:{"Content-Type":"application/json",apikey:anon,Authorization:`Bearer ${anon}`},body:JSON.stringify({username:"qa1113twssha",password:"Qa1113pass!"})});
const {token}=await l.json();
const show=(name,st,d)=>{const t=(d.iceServers||[]).filter(s=>/^turns?:/.test(String(s.urls))&&s.username&&s.credential);
console.log(name, st, "turnMode:", d.turnMode??d.error??d.code??"", "relayEntries:", t.length, "ttl:", d.ttl??"-");};
// 1) installed 1.11.13 client shape (legacy Authorization only)
let r=await fetch(`${sup}/functions/v1/thimar-turn`,{headers:{apikey:anon,Authorization:`Bearer ${token}`}});
show("legacy app client:", r.status, await r.json().catch(()=>({})));
// 2) fixed client shape
r=await fetch(`${sup}/functions/v1/thimar-turn`,{headers:{apikey:anon,Authorization:`Bearer ${anon}`,"X-Session-Token":token}});
show("fixed client:    ", r.status, await r.json().catch(()=>({})));
// 3) security: no session / forged / anon only
for (const [name,h] of [["no auth",{apikey:anon}],["anon only",{apikey:anon,Authorization:`Bearer ${anon}`}],["forged",{apikey:anon,Authorization:"Bearer aaa.bbb.ccc"}]]) {
  const rr=await fetch(`${sup}/functions/v1/thimar-turn`,{headers:h});
  console.log(name, rr.status, (await rr.text()).slice(0,60));
}
