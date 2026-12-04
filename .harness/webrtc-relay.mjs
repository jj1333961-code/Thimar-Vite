// اختبار قناة الوسائط عبر Metered TURN (relay فقط) بثلاثة إعدادات نقل:
// 1) كل مسارات Metered كما تصدرها الدالة المنشورة.
// 2) turns:…:443 فقط (TLS) — يحاكي شبكة تحجب UDP.
// 3) turn:…:443 فقط (TCP relay) — يحاكي شبكة تحجب UDP وTLS.
// المنفذان مأخوذان من بيانات الاعتماد المنشورة نفسها، ولا يُطبع أي سر.
import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import { readFileSync } from "node:fs";

const SB = "https://jbsvmpiwdwowizzfzlqr.supabase.co";
const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const anon = /^VITE_SUPABASE_ANON_KEY=(.+)$/m.exec(env)?.[1]?.trim()?.replace(/^"|"$/g, "");
if (!anon) throw new Error("anon key missing");

async function session(username, password) {
  const res = await fetch(`${SB}/functions/v1/thimar-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ action: "login", username, password }),
  });
  const json = await res.json();
  if (!json.token) throw new Error(`login failed for ${username}: ${res.status} ${JSON.stringify(json)}`);
  return json.token;
}

async function ice(token) {
  const res = await fetch(`${SB}/functions/v1/thimar-turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}`, "X-Session-Token": token },
    body: JSON.stringify({ action: "turn-status" }),
  });
  const json = await res.json();
  if (!json.iceServers?.length) throw new Error(`turn failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const token = await session("qa1113twssha", "Qa1113pass!");
const turn = await ice(token);
const metered = turn.iceServers.filter((s) => String(s.urls).includes("metered"));
const turnServer = metered.find((s) => s.username && s.credential) ?? metered[0];
const perUrl = metered.flatMap((server) =>
  (Array.isArray(server.urls) ? server.urls : [server.urls]).map((url) => ({ url, rest: server })),
);
const configs = [
  { name: "default (all published URLs)", servers: turn.iceServers },
  {
    name: "tls-443 only (UDP blocked)",
    servers: [{ ...turnServer, urls: "turns:global.relay.metered.ca:443" }],
  },
  {
    name: "tcp-443 only",
    servers: [{ ...turnServer, urls: "turn:global.relay.metered.ca:443" }],
  },
];

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const context = browser.contexts()[0] ?? (await browser.newContext());
const page = await context.newPage();
await page.goto("https://thimar.freebuff.page/", { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
await page.goto("about:blank");

const results = [];
for (const config of configs) {
  const outcome = await page.evaluate(async (input) => {
    const pcA = new RTCPeerConnection({ iceServers: input.servers, iceTransportPolicy: "relay" });
    const pcB = new RTCPeerConnection({ iceServers: input.servers, iceTransportPolicy: "relay" });
    const log = { relayCandidates: 0, connected: false, selected: null, received: 0, error: null };
    for (const pc of [pcA, pcB]) {
      pc.onicecandidate = (event) => {
        if (event.candidate && String(event.candidate.candidate).includes(" typ relay")) log.relayCandidates += 1;
        if (event.candidate) pc === pcA ? pcB.addIceCandidate(event.candidate).catch(() => {}) : pcA.addIceCandidate(event.candidate).catch(() => {});
      };
    }
    const channel = pcA.createDataChannel("probe");
    let messages = 0;
    channel.onmessage = () => {
      messages += 1;
    };
    pcB.ondatachannel = (event) => {
      event.channel.onmessage = () => {
        event.channel.send("pong");
      };
    };
    try {
      const offer = await pcA.createOffer();
      await pcA.setLocalDescription(offer);
      await pcB.setRemoteDescription(offer);
      const answer = await pcB.createAnswer();
      await pcB.setLocalDescription(answer);
      await pcA.setRemoteDescription(answer);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 20000);
        channel.onopen = () => {
          clearTimeout(timer);
          resolve();
        };
        pcA.onconnectionstatechange = () => {
          if (["failed", "closed"].includes(pcA.connectionState)) {
            clearTimeout(timer);
            resolve();
          }
        };
      });
      log.connected = channel.readyState === "open";
      channel.send("ping");
      await new Promise((resolve) => setTimeout(resolve, 2500));
      log.received = messages;
      const stats = await pcA.getStats();
      const candidates = new Map();
      let pair = null;
      stats.forEach((report) => {
        if (report.type === "local-candidate" || report.type === "remote-candidate") candidates.set(report.id, report);
        if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) pair = report;
        if (report.type === "transport") log.transport = report.dtlsState ?? "";
      });
      if (pair) {
        const local = candidates.get(pair.localCandidateId);
        log.selected = {
          localType: local?.candidateType ?? "",
          protocol: local?.protocol ?? "",
          relayProtocol: local?.relayProtocol ?? "",
          bytesSent: pair.bytesSent ?? 0,
          bytesReceived: pair.bytesReceived ?? 0,
        };
      }
    } catch (error) {
      log.error = error instanceof Error ? error.message : String(error);
    } finally {
      pcA.close();
      pcB.close();
    }
    return log;
  }, { servers: config.servers });
  results.push({ name: config.name, urls: config.servers.map((s) => s.urls), ...outcome });
  console.log(JSON.stringify({ name: config.name, ...outcome }));
}

console.log(JSON.stringify({ turnMode: turn.turnMode, urls: perUrl.map((item) => item.url), results }, null, 2));
await page.close();
