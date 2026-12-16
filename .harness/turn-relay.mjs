import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";

const api = fs.readFileSync("/workspace/chats/d946da0783ff8899ce10bfbb/src/lib/api.ts", "utf8");
const anon = api.match(/eyJ[A-Za-z0-9_.-]+/)[0];
const sup = "https://jbsvmpiwdwowizzfzlqr.supabase.co";

const login = await fetch(`${sup}/functions/v1/thimar-session`, {
  method: "POST",
  headers: { "Content-Type": "application/json", apikey: anon, Authorization: `Bearer ${anon}` },
  body: JSON.stringify({ username: "qa1113twssha", password: "Qa1113pass!" }),
});
const { token } = await login.json();
const turnRes = await fetch(`${sup}/functions/v1/thimar-turn`, {
  headers: { apikey: anon, Authorization: `Bearer ${anon}`, "X-Session-Token": token },
});
const turn = await turnRes.json();
const groups = (turn.iceServers || []).filter((s) => String(s.urls).includes("turn:"));

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto("http://localhost:5173/", { waitUntil: "commit" });
await page.setContent("<html><body>turn probe</body></html>");

for (const group of groups) {
  const result = await page.evaluate(async (server) => {
    const pc = new RTCPeerConnection({ iceServers: [server], iceTransportPolicy: "relay" });
    const errors = [];
    const candidates = [];
    pc.onicecandidateerror = (e) => errors.push({ code: e.errorCode, text: e.errorText, url: e.url });
    pc.onicecandidate = (e) => {
      if (e.candidate) candidates.push({ type: e.candidate.type, protocol: e.candidate.protocol, port: e.candidate.port });
    };
    pc.createDataChannel("probe");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 15000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); }
      };
    });
    const stats = [];
    (await pc.getStats()).forEach((r) => {
      if (r.type === "local-candidate") stats.push({ candidateType: r.candidateType, protocol: r.protocol, url: r.url || "" });
    });
    pc.close();
    return { errors, candidates, stats };
  }, group);
  console.log("\nSERVER", JSON.stringify(group.urls));
  console.log("errors:", JSON.stringify(result.errors));
  console.log("candidates:", JSON.stringify(result.candidates));
  console.log("relay:", result.stats.some((s) => s.candidateType === "relay"));
}

await ctx.close();
await browser.close();
