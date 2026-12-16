import { chromium } from "/workspace/homes/d946da0783ff8899ce10bfbb/tools/browser/node_modules/playwright/index.mjs";
import fs from "node:fs";
const [name, password] = ["qa1113twssha", "Qa1113pass!"];
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-dev-shm-usage", "--disable-gpu"],
});
const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") console.log("ERR", m.text().slice(0, 200)); });
await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await page.waitForTimeout(3000);
console.log("TEXT:", (await page.locator("body").innerText()).slice(0, 900));
console.log("INPUTS:", await page.locator("input").count(), await page.locator("input").evaluateAll((els) => els.map((e) => `${e.type}:${e.placeholder}:${e.name}`)));
fs.writeFileSync("/workspace/chats/d946da0783ff8899ce10bfbb/.harness/probe.png", await page.screenshot());
await browser.close();
