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
await page.getByRole("button", { name: "الرسائل", exact: true }).first().click();
await page.waitForTimeout(3000);
await page.locator('button[aria-label="محادثة جديدة"]').first().click();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "فردية" }).first().click();
await page.waitForTimeout(500);
const input = page.locator('input[placeholder="student:"], input[placeholder*="student"]').first();
await input.fill(creds[1].username);
await page.waitForTimeout(500);
await page.getByRole("button", { name: "بدء" }).first().click();
await page.waitForTimeout(3000);
const conv = page.locator("text=qa1113twsshb").first();
if (await conv.count()) { await conv.click(); await page.waitForTimeout(2000); }
await page.locator('button[aria-label="مكالمة صوتية"]').first().click();
await page.waitForTimeout(8000);
console.log("PAGE TEXT TAIL:", (await page.locator("body").innerText()).slice(-400).replace(/\n+/g, " | "));
await page.screenshot({ path: "/workspace/chats/d946da0783ff8899ce10bfbb/.harness/call-ui2.png" });
await browser.close();
