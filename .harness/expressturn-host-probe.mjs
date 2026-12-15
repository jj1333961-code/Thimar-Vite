import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const api = fs.readFileSync("/workspace/chats/d946da0783ff8899ce10bfbb/src/lib/api.ts", "utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const login = await fetch(`${sup}/functions/v1/thimar-session`, { method:"POST", headers:{ "Content-Type":"application/json", apikey:anon, Authorization:`Bearer ${anon}` }, body: JSON.stringify({ username:"qa1113twssha", password:"Qa1113pass!" }) });
const { token } = await login.json();
const turn = await (await fetch(`${sup}/functions/v1/thimar-turn`, { headers:{ apikey:anon, Authorization:`Bearer ${anon}`, "X-Session-Token":token } })).json();
const express = (turn.iceServers||[]).find((s)=>Array.isArray(s.urls) ? s.urls.some(u=>String(u).startsWith("turn")) : String(s.urls).includes("turn:") && String(s.urls).includes("expressturn"));
if (!express) { console.log("no express entry"); process.exit(1); }
const hosts = ["free.expressturn.com","relay1.expressturn.com"];
const urls = [];
for (const h of hosts) {
  urls.push(`turn:${h}:3478`, `turn:${h}:3478?transport=tcp`, `turn:${h}:443?transport=tcp`, `turns:${h}:443?transport=tcp`);
}
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto("http://localhost:5173/", { waitUntil: "commit" });
await page.setContent("<html><body>probe</body></html>");
for (const url of urls) {
  const r = await page.evaluate(async ({url, username, credential}) => {
    const pc = new RTCPeerConnection({ iceServers:[{urls:url, username, credential}], iceTransportPolicy:"relay" });
    const errors=[]; pc.onicecandidateerror=(e)=>errors.push({code:e.errorCode,url:e.url});
    pc.createDataChannel("p");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((res)=>{ const t=setTimeout(res,7000); pc.onicegatheringstatechange=()=>{ if(pc.iceGatheringState==="complete"){clearTimeout(t);res();} }; });
    const types=[]; (await pc.getStats()).forEach((s)=>{ if(s.type==="local-candidate") types.push(s.candidateType); });
    pc.close(); return { errors, relay: types.includes("relay"), types:[...new Set(types)] };
  }, { url, username: express.username, credential: express.credential });
  console.log(url, JSON.stringify(r));
}
await ctx.close(); await browser.close();
