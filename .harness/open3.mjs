import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
const browser = await chromium.connectOverCDP("http://127.0.0.1:9333");
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto("http://localhost:5173/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(6000);
console.log("BODY:", (await page.locator("body").innerText()).slice(0, 600).replace(/\n+/g, " | "));
console.log("HASH:", await page.evaluate(() => location.href + " " + JSON.stringify(Object.keys(localStorage))));
await browser.close();
