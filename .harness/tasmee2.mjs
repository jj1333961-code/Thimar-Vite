import { open, ensureLoggedIn, openMushafPage1 } from "./lib.mjs";
const { browser, page } = await open();
await ensureLoggedIn(page);
await openMushafPage1(page);
const ayah = page.locator("[aria-label*='الفاتحة — الآية ١']").first();
const box = await ayah.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
await page.waitForTimeout(1200);
await page.locator(".mushaf-ayah-menu-btn[aria-label='تسميع الآيات']").click();
await page.waitForTimeout(2500);
await page.getByRole("button", { name: /الصفحة ١/ }).first().click();
await page.waitForTimeout(800);
console.log("scope note:", (await page.locator(".mushaf-tasmee-inline, .mushaf-tasmee-layer").innerText()).split("\n").filter((l) => l.includes("كلمة")).join(" | "));
const startBtn = page.getByRole("button", { name: "ابدأ", exact: true });
await startBtn.evaluate((el) => (el).click());
const t0 = Date.now();
for (let i = 0; i < 30; i += 1) {
  await page.waitForTimeout(2000);
  const snap = await page.evaluate(() => {
    const words = [...document.querySelectorAll(".mushaf-tasmee-inline-word")];
    const cls = (c) => words.filter((w) => w.classList.contains(c)).length;
    const cur = document.querySelector(".mushaf-tasmee-inline-word.is-current");
    const note = document.querySelector(".tasmee-recorder-note")?.textContent ?? "";
    return { total: words.length, correct: cls("is-correct"), wrong: cls("is-wrong"), pending: cls("is-pending"), current: cur?.textContent ?? "", note };
  });
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(snap));
  if (snap.correct + snap.wrong >= snap.total && snap.total > 0) break;
  const err = await page.locator(".mushaf-tasmee-inline .error, .mushaf-tasmee-inline, .mushaf-tasmee-layer [role=alert]").count().catch(() => 0);
  if (err) console.log("alert:", (await page.locator("[role=alert]").first().innerText()).slice(0, 120));
}
await page.locator("button[aria-label='إنهاء التسميع']").first().click().catch(() => {});
await page.waitForTimeout(2500);
console.log("RESULT:", (await page.locator("body").innerText()).slice(-1200).replace(/\n+/g, " | "));
await page.screenshot({ path: "result.png" });
await browser.close();
