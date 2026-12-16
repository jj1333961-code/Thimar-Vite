import fs from "node:fs";
const api = fs.readFileSync("src/lib/api.ts","utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup="https://jbsvmpiwdwowizzfzlqr.supabase.co";
const login = await fetch(`${sup}/functions/v1/thimar-session`,{method:"POST",headers:{"Content-Type":"application/json",apikey:anon,Authorization:`Bearer ${anon}`,Origin:"https://thimar.freebuff.page"},body:JSON.stringify({username:"qa1113twssha",password:"Qa1113pass!"})});
const {token}=await login.json();
console.log("login:", login.status, "token len:", token?.length);
const origins=["https://thimar.freebuff.page","https://localhost","http://localhost","capacitor://localhost","null",null];
for (const origin of origins) {
  const headers={apikey:anon,Authorization:`Bearer ${anon}`,"X-Session-Token":token};
  if (origin) headers.Origin=origin;
  const r=await fetch(`${sup}/functions/v1/thimar-turn`,{headers});
  const d=await r.json().catch(()=>({}));
  const turn=(d.iceServers||[]).filter(s=>/^turns?:/.test(String(s.urls))&&s.username&&s.credential);
  console.log(JSON.stringify(origin), "status",r.status,"acao",r.headers.get("access-control-allow-origin"),"turnMode",d.turnMode,"relayEntries",turn.length,"urls",JSON.stringify(turn.map(t=>t.urls)));
}
// preflight as the native WebView would send it
const pre=await fetch(`${sup}/functions/v1/thimar-turn`,{method:"OPTIONS",headers:{Origin:"https://localhost","Access-Control-Request-Method":"GET","Access-Control-Request-Headers":"apikey,authorization,x-session-token"}});
console.log("preflight(https://localhost):",pre.status,"acao",pre.headers.get("access-control-allow-origin"),"acah",pre.headers.get("access-control-allow-headers"));
