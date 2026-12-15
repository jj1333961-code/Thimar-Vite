import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on("console", (m) => { if (m.type() === "error") console.log("ERR", m.text().slice(0, 200)); });
await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4500);
if ((await page.locator("body").innerText()).includes("تسجيل الدخول")) {
  const fs = await import("node:fs");
  const creds = JSON.parse(fs.readFileSync("/tmp/qa-1113.json", "utf8"));
  await page.locator('input[name="username"], input[placeholder*="اسم المستخدم"]').first().fill(creds[0].username);
  await page.locator('input[type="password"]').first().fill(creds[0].password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).first().click();
  await page.waitForTimeout(8000);
}
await page.getByRole("button", { name: "المصحف", exact: true }).first().click();
await page.waitForTimeout(3000);
const surahBtn = page.locator("text=سورة الفاتحة").first();
if (await surahBtn.count()) { await surahBtn.click(); await page.waitForTimeout(2500); }
else { console.log("no surah list, maybe already in pages"); }
const ayah = page.locator('[aria-label*="الفاتحة — الآية ١"]').first();
console.log("ayah count", await ayah.count());
await ayah.click();
await page.waitForTimeout(1500);
console.log("MENU:", (await page.locator("body").innerText()).slice(-500).replace(/\n+/g, " | "));
const tasmee = page.getByRole("button", { name: /تسميع الآيات/ }).first();
console.log("tasmee btn", await tasmee.count());
await tasmee.click();
await page.waitForTimeout(2500);
console.log("SHEET:", (await page.locator("body").innerText()).slice(-900).replace(/\n+/g, " | "));
console.log("SHEET BUTTONS:", (await page.locator(".mushaf-tasmee-layer button, .mushaf-tasmee-inline button").evaluateAll((els) => els.map((e) => (e.getAttribute("aria-label") || e.innerText || "").trim()).filter(Boolean))).join(" / "));
await page.screenshot({ path: "/workspace/chats/d946da0783ff8899ce10bfbb/.harness/sheet.png" });
await browser.close();
