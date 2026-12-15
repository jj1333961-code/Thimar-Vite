import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
page.on("console", (m) => console.log("CONSOLE", m.type(), m.text().slice(0, 200)));
page.on("requestfailed", (r) => console.log("REQFAILED", r.url().slice(0, 80), r.failure()?.errorText));
page.on("response", async (r) => {
  const u = r.url();
  if (u.includes("thimar-session") || u.includes("thimar-calls") || u.includes("thimar-turn")) {
    let body = "";
    try { body = await r.text(); } catch {}
    console.log("RESP", r.status(), u.split("/").pop(), body.slice(0, 200));
  }
});
await page.goto("https://thimar.freebuff.page/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
const creds = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));
await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(creds[0].username);
await page.locator('input[type="password"]').first().fill(creds[0].password);
const remember = page.locator('input[type="checkbox"]').first();
if (await remember.count()) await remember.check().catch(() => {});
await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
await page.waitForTimeout(10000);
console.log("LOGGED IN?", !(await page.locator("body").innerText()).includes("تسجيل الدخول"));
await page.screenshot({ path: "/workspace/chats/d946da0783ff8899ce10bfbb/.harness/prod.png" });
await browser.close();
