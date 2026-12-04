import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") console.log("ERR", m.text().slice(0, 220)); });
await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
const body = await page.locator("body").innerText();
if (body.includes("تسجيل الدخول")) {
  const creds = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));
  await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(creds[0].username);
  await page.locator('input[type="password"]').first().fill(creds[0].password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
  await page.waitForTimeout(8000);
}
await page.getByRole("button", { name: "المصحف", exact: true }).first().click();
await page.waitForTimeout(4000);
console.log("MUSHAF:", (await page.locator("body").innerText()).slice(0, 700).replace(/\n+/g, " | "));
console.log("BUTTONS:", (await page.locator("button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.innerText || "").trim()).filter(Boolean))).join(" / "));
await page.screenshot({ path: "/workspace/chats/d946da0783ff8899ce10bfbb/.harness/mushaf.png" });
await browser.close();
