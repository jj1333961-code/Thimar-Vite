import fs from "node:fs";
const api = fs.readFileSync("src/lib/api.ts","utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup="https://jbsvmpiwdwowizzfzlqr.supabase.co";
const l=await fetch(`${sup}/functions/v1/thimar-session`,{method:"POST",headers:{"Content-Type":"application/json",apikey:anon,Authorization:`Bearer ${anon}`},body:JSON.stringify({username:"qa1113twssha",password:"Qa1113pass!"})});
const {token}=await l.json();
const probe=async(name,url,headers)=>{
  const r=await fetch(url,{headers});
  console.log(name, r.status, (await r.text()).slice(0,120).replace(/\n/g," "));
};
await probe("turn  legacy-auth ", `${sup}/functions/v1/thimar-turn`, {apikey:anon,Authorization:`Bearer ${token}`});
await probe("turn  fixed-auth  ", `${sup}/functions/v1/thimar-turn`, {apikey:anon,Authorization:`Bearer ${anon}`,"X-Session-Token":token});
await probe("calls legacy-auth ", `${sup}/functions/v1/thimar-calls`, {apikey:anon,Authorization:`Bearer ${token}`, "Content-Type":"application/json"});
