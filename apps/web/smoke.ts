import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite-plus";

await using browser = await chromium.launch();
const site = await preview({ preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
try {
  const url = site.resolvedUrls?.local[0];
  assert(url);
  const viewports = [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ];
  const motion = ["no-preference", "reduce"] as const;
  await Promise.all(
    viewports.flatMap((viewport) =>
      motion.map(async (reducedMotion) => {
        await using page = await browser.newPage({ viewport, reducedMotion });
        page.setDefaultTimeout(5000);
        const failures: string[] = [];
        page.on("pageerror", (error) => failures.push(error.message));
        page.on("response", (response) => {
          if (response.status() >= 400) failures.push(response.url());
        });
        await page.goto(url);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const title = page.getByRole("heading", { level: 1 });
        assert.match(await title.innerText(), /What if the bridge\s+fell apart behind you\?/i);
        await page.screenshot({
          path: `../../.headless/site/${viewport.width}-${reducedMotion}.png`,
        });
        await page.getByRole("link", { name: "See how it works" }).click();
        await page.waitForURL(new URL("#request", url).href);
        await page.waitForFunction(() => {
          const scene = document.getElementById("request")?.getBoundingClientRect();
          return scene && Math.abs(scene.top) < 1;
        });
        const request = page.getByRole("heading", { name: /Make each stone fall/ });
        assert.match(await request.innerText(), /one second/);
        if (reducedMotion === "reduce") {
          assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
        }
        await page.screenshot({
          path: `../../.headless/site/${viewport.width}-${reducedMotion}-bridge.png`,
        });
        const recording = page.getByRole("figure");
        await recording.scrollIntoViewIfNeeded();
        assert.match(await recording.innerText(), /Recording coming soon/);
        await page.getByRole("heading", { name: /second chance/ }).scrollIntoViewIfNeeded();
        const offer = page.getByRole("link", { name: "Get Rofoundry" }).first();
        await offer.click();
        await page.waitForURL(new URL("#license", url).href);
        await page.waitForFunction(() => {
          const heading = document.querySelector("#license h2")?.getBoundingClientRect();
          return heading && heading.top >= 0 && heading.bottom <= innerHeight;
        });
        assert.match(await page.locator("#license").innerText(), /lifetime/i);
        const question = page.locator("summary").first();
        const answer = page.locator("details p").first();
        await question.click();
        await answer.waitFor({ state: "visible" });
        await question.press("Enter");
        await answer.waitFor({ state: "hidden" });
        await page.getByRole("link", { name: "Back to top" }).click();
        await page.waitForFunction(() => scrollY === 0);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(failures, []);
        process.stdout.write(
          `Web smoke passed at ${viewport.width}x${viewport.height}, motion ${reducedMotion}\n`,
        );
      }),
    ),
  );
} finally {
  await site.close();
}
