import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";

const A = { username: "qa1113twssha", password: "Qa1113pass!" };
const B = { username: "qa1113twsshb", password: "Qa1113pass!" };

const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
console.log("contexts", browser.contexts().length);

function wire(page, tag) {
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" || t.includes("call-diag") || t.includes("session")) {
      console.log(tag, "CONSOLE", m.type(), t.slice(0, 200));
    }
  });
  page.on("response", async (r) => {
    const u = r.url();
    if (u.includes("thimar-turn") || u.includes("thimar-calls")) {
      let body = "";
      try { body = await r.text(); } catch {}
      if (r.status() >= 400) console.log(tag, "RESP", r.status(), u.split("/").pop(), body.slice(0, 160));
    }
  });
}

async function login(page, user) {
  await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4500);
  const userInput = page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first();
  if (await userInput.count()) {
    await userInput.fill(user.username);
    await page.locator('input[type="password"]').first().fill(user.password);
    const remember = page.locator('input[type="checkbox"]').first();
    if (await remember.count()) await remember.check().catch(() => {});
    await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
    await page.waitForTimeout(8000);
  }
}

async function openMessages(page) {
  await page.getByRole("button", { name: "الرسائل", exact: true }).first().click();
  await page.waitForTimeout(2500);
}

async function ensureConversation(page, peerName) {
  const peer = page.locator(`text=${peerName}`).first();
  if (await peer.count()) {
    await peer.click();
    await page.waitForTimeout(2000);
    return;
  }
  await page.locator('button[aria-label="محادثة جديدة"]').first().click();
  await page.waitForTimeout(1200);
  await page.getByRole("button", { name: "فردية" }).first().click();
  await page.waitForTimeout(400);
  await page.locator('input[placeholder="student:"], input[placeholder*="student"]').first().fill(peerName);
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: "بدء" }).first().click();
  await page.waitForTimeout(2500);
  const conv = page.locator(`text=${peerName}`).first();
  if (await conv.count()) { await conv.click(); await page.waitForTimeout(1800); }
}

async function callLabel(page) {
  const el = page.locator(".call-overlay, [class*='call-']").first();
  const text = await page.locator("body").innerText();
  const line = text.split("\n").find((l) => /جارٍ الاتصال|جارٍ الربط|انتهت المكالمة|تعذّرت المكالمة|^\d\d:\d\d/.test(l.trim()));
  return (line || "").trim();
}

async function stats(page) {
  return page.evaluate(async () => {
    const pcs = window.__thimarPCs || [];
    const out = [];
    for (const pc of pcs) {
      const s = await pc.getStats();
      let audioIn = 0, audioOut = 0, videoIn = 0, frames = 0, state = pc.connectionState, ice = pc.iceConnectionState;
      s.forEach((r) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") audioIn += r.bytesReceived || 0;
        if (r.type === "outbound-rtp" && r.kind === "audio") audioOut += r.bytesSent || 0;
        if (r.type === "inbound-rtp" && r.kind === "video") { videoIn += r.bytesReceived || 0; frames += r.framesDecoded || 0; }
      });
      out.push({ state, ice, audioIn, audioOut, videoIn, frames });
    }
    return out;
  });
}

async function endCall(page) {
  const btn = page.getByRole("button", { name: /إنهاء/ }).first();
  if (await btn.count()) { await btn.click().catch(() => {}); }
}

const ctxA = await browser.newContext({ viewport: { width: 420, height: 900 } });
const ctxB = await browser.newContext({ viewport: { width: 420, height: 900 } });
for (const ctx of [ctxA, ctxB]) {
  await ctx.addInitScript(() => {
    const Orig = window.RTCPeerConnection;
    window.__thimarPCs = [];
    window.RTCPeerConnection = function (...args) {
      const pc = new Orig(...args);
      window.__thimarPCs.push(pc);
      return pc;
    };
    window.RTCPeerConnection.prototype = Orig.prototype;
  });
}
const pageA = await ctxA.newPage();
const pageB = await ctxB.newPage();
wire(pageA, "A");
wire(pageB, "B");

await Promise.all([login(pageA, A), login(pageB, B)]);
await Promise.all([openMessages(pageA), openMessages(pageB)]);
await ensureConversation(pageA, B.username);

async function runCall(mode) {
  console.log(`\n=== ${mode} call ===`);
  await pageA.locator(`button[aria-label="${mode === "video" ? "مكالمة فيديو" : "مكالمة صوتية"}"]`).first().click();
  await pageA.waitForTimeout(2500);
  console.log("A after start:", await callLabel(pageA));

  const accept = pageB.getByRole("button", { name: /قبول/ }).first();
  await accept.waitFor({ state: "visible", timeout: 25000 });
  console.log("B incoming visible");
  await accept.click();
  await pageB.waitForTimeout(2000);
  console.log("B after accept:", await callLabel(pageB));

  for (let i = 1; i <= 12; i += 1) {
    await pageA.waitForTimeout(2500);
    const a = await stats(pageA);
    const b = await stats(pageB);
    console.log(`t+${i * 2.5}s`, "A", JSON.stringify(a), "B", JSON.stringify(b));
    const connected = [...a, ...b].some((x) => x.state === "connected" || x.ice === "connected" || x.ice === "completed");
    if (connected && i >= 3) break;
  }
  console.log("A label:", await callLabel(pageA), "| B label:", await callLabel(pageB));
  await pageA.screenshot({ path: `/workspace/chats/d946da0783ff8899ce10bfbb/.harness/two-${mode}-a.png` });
  await pageB.screenshot({ path: `/workspace/chats/d946da0783ff8899ce10bfbb/.harness/two-${mode}-b.png` });
  await endCall(pageA);
  await pageA.waitForTimeout(4000);
  console.log("After end — A:", await callLabel(pageA), "| B:", await callLabel(pageB));
  await pageA.waitForTimeout(1500);
}

await runCall("audio");
await pageA.waitForTimeout(2000);
await runCall("video");

await ctxA.close();
await ctxB.close();
await browser.close();
