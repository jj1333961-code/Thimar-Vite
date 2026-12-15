import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
const configs = [
  { name: "freestun-udp", urls: "turn:freestun.net:3478", username: "free", credential: "free" },
  { name: "freestun-tcp", urls: "turn:freestun.net:3478?transport=tcp", username: "free", credential: "free" },
  { name: "freestun-tls", urls: "turns:freestun.net:5349?transport=tcp", username: "free", credential: "free" },
  { name: "expressturn-tls-port443", urls: "turn:relay1.expressturn.com:443?transport=tcp", username: "x", credential: "y" },
];
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto("http://localhost:5173/", { waitUntil: "commit" });
await page.setContent("<html><body>probe</body></html>");
for (const cfg of configs) {
  const r = await page.evaluate(async (server) => {
    const pc = new RTCPeerConnection({ iceServers: [server], iceTransportPolicy: "relay" });
    const errors = [];
    pc.onicecandidateerror = (e) => errors.push({ code: e.errorCode, url: e.url });
    pc.createDataChannel("p");
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((res) => { const t = setTimeout(res, 8000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); res(); } }; });
    const stats = []; (await pc.getStats()).forEach((s) => { if (s.type === "local-candidate") stats.push(s.candidateType); });
    pc.close();
    return { errors, relay: stats.includes("relay"), types: [...new Set(stats)] };
  }, { urls: cfg.urls, username: cfg.username, credential: cfg.credential });
  console.log(cfg.name, JSON.stringify(r));
}
await ctx.close(); await browser.close();
