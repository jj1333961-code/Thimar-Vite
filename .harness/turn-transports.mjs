// يختبر كل نقل TURN على حدة (UDP / TCP / TLS 443) عبر Chromium حقيقي،
// ويعتبر النجاح فقط عند جمع مرشح relay من ذلك النقل تحديدًا.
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
const entry = (turn.iceServers || []).find((s) => String(s.urls).includes("metered.ca") && s.credential);
if (!entry) {
  console.error("no metered credential in response", turn);
  process.exit(1);
}

const transports = [
  "turn:global.relay.metered.ca:80?transport=udp",
  "turn:global.relay.metered.ca:80?transport=tcp",
  "turn:global.relay.metered.ca:443?transport=udp",
  "turn:global.relay.metered.ca:443?transport=tcp",
  "turns:global.relay.metered.ca:443?transport=tcp",
];

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto("http://localhost:5173/", { waitUntil: "commit" }).catch(() => {});
await page.setContent("<html><body>transport probe</body></html>");

const results = [];
for (const url of transports) {
  const started = Date.now();
  const result = await page.evaluate(
    async ({ server, username, credential }) => {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: server, username, credential }],
        iceTransportPolicy: "relay",
      });
      const errors = [];
      const candidates = [];
      pc.onicecandidateerror = (e) => errors.push({ code: e.errorCode, text: e.errorText, url: e.url });
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          candidates.push({
            type: e.candidate.type,
            protocol: e.candidate.protocol,
            address: (e.candidate.address || "").replace(/[0-9]+$/g, "x"),
            port: e.candidate.port,
          });
        }
      };
      pc.createDataChannel("probe");
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 20000);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") {
            clearTimeout(timer);
            resolve();
          }
        };
      });
      pc.close();
      return { candidates, errors };
    },
    { server: url, username: entry.username, credential: entry.credential },
  );
  const relay = result.candidates.filter((c) => c.type === "relay");
  results.push({
    url,
    ms: Date.now() - started,
    relay: relay.length > 0,
    relayCandidates: relay,
    allCandidateTypes: [...new Set(result.candidates.map((c) => `${c.type}/${c.protocol}`))],
    errors: result.errors,
  });
  console.log(
    `${relay.length ? "PASS" : "FAIL"}  ${url}  relay=${relay.length}  types=${[...new Set(result.candidates.map((c) => c.type + "/" + c.protocol))].join(",") || "-"}  errors=${JSON.stringify(result.errors)}`,
  );
}

await ctx.close();
fs.writeFileSync(
  "/workspace/chats/d946da0783ff8899ce10bfbb/artifacts/turn-transports.json",
  JSON.stringify({ generatedAt: new Date().toISOString(), turnMode: turn.turnMode, transports: results }, null, 2),
);
