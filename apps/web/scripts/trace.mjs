import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

// node scripts/trace.mjs http://localhost:4173 .lighthouse/before
const [, , url, output] = process.argv;
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
async function measure(run) {
  const page = await browser.newPage({ viewport: { width: 412, height: 823 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.addInitScript(() => {
    window.events = [];
    new PerformanceObserver((list) => {
      for (const event of list.getEntries()) {
        if (event.interactionId) window.events.push(event.toJSON());
      }
    }).observe({ type: "event", durationThreshold: 16 });
  });
  if (run === 1) await browser.startTracing(page, { path: output + "/trace.json" });
  await page.goto(url);
  await page.locator("figure[data-phase]").waitFor({ state: "attached" });
  await page.waitForTimeout(1000);
  await page
    .locator("#request")
    .evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
  const results = [];
  async function click(name, scroll = false) {
    const button = page.getByRole("button", { name, exact: true });
    if (scroll)
      await button.evaluate((element) =>
        element.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    await page.waitForTimeout(350);
    const start = await page.evaluate(() => performance.mark("click").startTime);
    await button.click();
    await page.waitForTimeout(350);
    const events = await page.evaluate(
      (t) => window.events.filter((event) => event.startTime >= t),
      start,
    );
    results.push({
      name,
      duration: events.length ? Math.max(...events.map((event) => event.duration)) : null,
      events,
    });
    if (name === "Pause" || name === "Resume")
      await page
        .getByRole("button", { name: name === "Pause" ? "Resume" : "Pause", exact: true })
        .waitFor();
    else
      assert.equal(
        await button.getAttribute(name.startsWith("Do I") ? "aria-expanded" : "aria-pressed"),
        "true",
        name,
      );
  }
  await click("Show typing");
  await click("Show voice input");
  await click("Pause");
  await click("Resume");
  await click("Tablet", true);
  await click("Phone", true);
  await click("Do I need to know how to code?", true);
  if (run === 1) await browser.stopTracing();
  assert.deepEqual(errors, []);
  await writeFile(output + "/events" + run + ".json", JSON.stringify(results, null, 2));
  console.log(
    run,
    results.map((result) => result.duration),
  );
  await page.close();
}
try {
  await measure(1);
  await measure(2);
  await measure(3);
  await measure(4);
  await measure(5);
} finally {
  await browser.close();
}
