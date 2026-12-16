import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto("https://thimar.freebuff.page/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
const creds = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));
await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(creds[0].username);
await page.locator('input[type="password"]').first().fill(creds[0].password);
const remember = page.locator('input[type="checkbox"]').first();
if (await remember.count()) await remember.check().catch(() => {});
await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
await page.waitForTimeout(9000);
const token = await page.evaluate(() => sessionStorage.getItem("thimar_session_token") || localStorage.getItem("thimar_session_token"));
console.log("token present:", !!token, "len", token?.length);
const res = await page.evaluate(async ({ token, callee }) => {
  const r = await fetch("https://jbsvmpiwdwowizzfzlqr.supabase.co/functions/v1/thimar-calls", {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Impic3ZtcGl3ZHdvd2l6emZ6bHFyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjQ3NjQ1NzksImV4cCI6MjA4MDM0MDU3OX0.5xJhN1xq0xJhN1xq0xJhN1xq0xJhN1xq0xJhN1xq0", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: "create", callerId: "acc-1795988435247", calleeId: "acc-1795988436091", mode: "audio", timeoutSec: 45 }),
  });
  const t = await r.text();
  return { status: r.status, body: t.slice(0, 300) };
}, { token, callee: creds[1].id });
console.log("CREATE:", JSON.stringify(res));
await browser.close();
