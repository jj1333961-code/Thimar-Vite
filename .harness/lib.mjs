import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";

export const CREDS = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));

export async function open(cdp = "http://127.0.0.1:9333") {
  const browser = await chromium.connectOverCDP(cdp);
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE_ERROR:", m.text().slice(0, 240)); });
  page.on("pageerror", (e) => console.log("PAGE_ERROR:", String(e).slice(0, 300)));
  return { browser, ctx, page };
}

export async function ensureLoggedIn(page, account = CREDS[0]) {
  await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(4500);
  if (!(await page.locator("body").innerText()).includes("تسجيل الدخول")) return true;
  await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(account.username);
  await page.locator('input[type="password"]').first().fill(account.password);
  const remember = page.locator('input[type="checkbox"]').first();
  if (await remember.count()) await remember.check().catch(() => {});
  await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
  await page.waitForTimeout(8000);
  return !(await page.locator("body").innerText()).includes("تسجيل الدخول");
}

export async function openMushafPage1(page) {
  const mushaf = page.getByRole("button", { name: "المصحف", exact: true }).first();
  if (await mushaf.count()) { await mushaf.click(); await page.waitForTimeout(3000); }
  const surah = page.locator("text=سورة الفاتحة").first();
  if (await surah.count()) { await surah.click(); await page.waitForTimeout(3000); }
  await page.waitForTimeout(1000);
}
