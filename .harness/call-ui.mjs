import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error" || m.text().includes("call-diag") || m.text().includes("session")) console.log("CONSOLE", m.type(), m.text().slice(0, 260)); });
page.on("response", async (r) => {
  const u = r.url();
  if (u.includes("thimar-session") || u.includes("thimar-calls") || u.includes("thimar-turn")) {
    let body = ""; try { body = await r.text(); } catch {}
    console.log("RESP", r.status(), u.split("/").pop(), body.slice(0, 220));
  }
});
await page.goto("https://thimar.freebuff.page/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
const creds = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));
await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(creds[0].username);
await page.locator('input[type="password"]').first().fill(creds[0].password);
const remember = page.locator('input[type="checkbox"]').first();
if (await remember.count()) await remember.check().catch(() => {});
await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
await page.waitForTimeout(9000);
// open messages
await page.getByRole("button", { name: "الرسائل", exact: true }).first().click();
await page.waitForTimeout(3000);
await page.locator('button[aria-label="محادثة جديدة"]').first().click();
await page.waitForTimeout(1500);
// fill username and create direct
await page.locator('input[placeholder*="اسم المستخدم"], input[name="username"]').last().fill(creds[1].username);
await page.waitForTimeout(500);
// try create direct button
const btns = await page.locator("button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.innerText || "").trim()).filter(Boolean));
console.log("BUTTONS", btns.filter((b) => /مستخدم|مباشر|إنشاء|direct/i.test(b)).join(" / "));
// click a button whose text includes "مباشر" or contains username submit
await page.getByRole("button", { name: /مباشر|إنشاء|إضافة/ }).first().click().catch(() => {});
await page.waitForTimeout(3000);
// select conversation if any
const conv = page.locator("text=qa1113twsshb").first();
if (await conv.count()) { await conv.click(); await page.waitForTimeout(2000); }
// click audio call
await page.locator('button[aria-label="مكالمة صوتية"]').first().click();
await page.waitForTimeout(8000);
console.log("ALERT?", await page.evaluate(() => window.__lastAlert));
await page.screenshot({ path: "/workspace/chats/d946da0783ff8899ce10bfbb/.harness/call-ui.png" });
await browser.close();
