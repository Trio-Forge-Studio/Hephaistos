import assert from "node:assert/strict";
import { chromium, type Locator, type Page } from "playwright-core";
import { preview } from "vite-plus";

async function checkCrossing(page: Page, path: string) {
  await page.evaluate(() => {
    scrollTo({ top: scrollY / 2, behavior: "instant" });
    return new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  });
  const request = page.getByRole("heading", { name: /Make each stone fall/ });
  const clear = await request.evaluate(
    (heading) =>
      !heading.checkVisibility({ opacityProperty: true }) ||
      heading.getBoundingClientRect().top >= innerHeight,
  );
  assert(clear, "The request must stay out of the way during the jump");
  const frame = await page.screenshot({ path });
  const acrossScreen = await page.evaluate(async (png) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const strip = new OffscreenCanvas(3, 1).getContext("2d");
    if (!strip) return false;
    strip.imageSmoothingQuality = "high";
    strip.drawImage(image, 0, image.height * 0.4, image.width, 1, 0, 0, 3, 1);
    const pixels = strip.getImageData(0, 0, 3, 1).data;
    const reds = pixels.filter((_, i) => i % 4 === 0);
    const blues = pixels.filter((_, i) => i % 4 === 2);
    return Math.min(...reds) > 200 && Math.max(...blues) < 128;
  }, frame.toString("base64"));
  assert(acrossScreen, "Molten metal must cross the full width between the two runners");
}

async function checkIdea(example: Locator, prompt: RegExp) {
  assert.match(await example.innerText(), prompt);
  const illustration = example.getByRole("img");
  await illustration.evaluate((image: HTMLImageElement) => image.decode());
  assert(await illustration.isVisible());
}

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
        const path = `../../.headless/site/${viewport.width}-${reducedMotion}`;
        await page.screenshot({ path: `${path}.png` });
        await page.getByRole("link", { name: "See how it works" }).click();
        await page.waitForURL(new URL("#request", url).href);
        await page.waitForFunction(() => {
          const scene = document.getElementById("request")?.getBoundingClientRect();
          return scene && Math.abs(scene.top) < 1;
        });
        const request = page.getByRole("heading", { name: /Make each stone fall/ });
        assert.match(await request.innerText(), /one second/);
        await page.screenshot({ path: `${path}-bridge.png` });
        if (reducedMotion === "reduce") {
          assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
        } else {
          await checkCrossing(page, `${path}-crossing.png`);
        }
        const example = page.getByRole("figure");
        const ideas = page.getByRole("link", { name: "Game ideas" });
        if (await ideas.isVisible()) {
          await ideas.click();
          await page.waitForURL(new URL("#ideas", url).href);
          await page.waitForFunction(() => {
            const heading = document.getElementById("ideas")?.getBoundingClientRect();
            const header = document.querySelector("header")?.getBoundingClientRect();
            return heading && header && Math.abs(heading.top - header.bottom) < 1;
          });
        } else {
          await example.scrollIntoViewIfNeeded();
        }
        assert.match(await example.innerText(), /Concept art .*recording coming soon/);
        await checkIdea(example, /ring the bell/);
        await page.screenshot({ path: `${path}-ideas.png` });
        const treasure = page.getByRole("radio", { name: "Treasure hunt" });
        await treasure.check();
        await checkIdea(example, /Hide a key/);
        await treasure.press("ArrowRight");
        assert(await page.getByRole("radio", { name: "Co-op" }).isChecked());
        await checkIdea(example, /Open the gate/);
        await page.getByRole("heading", { name: /second chance/ }).scrollIntoViewIfNeeded();
        const offer = page.getByRole("link", { name: "Get Rofoundry" }).first();
        await offer.click();
        await page.waitForURL(new URL("#license", url).href);
        await page.waitForFunction(() => {
          const heading = document.querySelector("#license h2")?.getBoundingClientRect();
          return heading && heading.top >= 0 && heading.bottom <= innerHeight;
        });
        assert.match(await page.locator("#license").innerText(), /lifetime/i);
        await page.getByRole("link", { name: "Check what you’ll need" }).click();
        await page.waitForURL(new URL("#setup", url).href);
        await page.locator("#setup").waitFor({ state: "visible" });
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
