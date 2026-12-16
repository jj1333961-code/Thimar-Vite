import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox","--disable-dev-shm-usage","--disable-gpu","--single-process"] });
const page = await browser.newPage();
await page.goto("data:text/html,<h1>ok</h1>");
console.log("TITLE", await page.title(), await page.locator("h1").innerText());
await page.goto("http://127.0.0.1:4173/", { waitUntil: "domcontentloaded" });
console.log("TEXT", (await page.locator("body").innerText()).slice(0, 200));
await browser.close();
