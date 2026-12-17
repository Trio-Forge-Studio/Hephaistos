import assert from "node:assert/strict";
import { chromium, type Page } from "playwright-core";
import { preview } from "vite-plus";

import { checkAccessibility } from "./checks/a11y.ts";
import { checkSeo } from "./checks/seo.ts";

async function checkCrossing(page: Page, path: string) {
  const drift = await page.evaluate(async () => {
    const end = scrollY;
    const stage = document.querySelector("[data-slot=stage]")!;
    const composer = document.querySelector("[data-slot=composer]")!;
    const offset = () => composer.getBoundingClientRect().top - stage.getBoundingClientRect().top;
    const resting = offset();
    const seek = async (position: number) => {
      scrollTo({ top: end * position, behavior: "instant" });
      await new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
      return Math.abs(offset() - resting);
    };
    const max = Math.max(await seek(0.7), await seek(0.95), await seek(1.1), await seek(0.75));
    await seek(0.5);
    return max;
  });
  assert(drift < 1, `Composer moved ${drift}px relative to the bridge while scrolling`);
  const request = page.locator("#request h2");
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

async function checkComposer(page: Page, path: string, reducedMotion: boolean) {
  const demo = page.getByRole("figure", { name: "Rofoundry composer demo" });
  const typing = demo.getByRole("button", { name: "Show typing" });
  const voice = demo.getByRole("button", { name: "Show voice input" });
  const request = demo.getByText("Make each stone fall one second after I step on it.", {
    exact: true,
  });
  const scope = demo.locator("canvas");
  if (reducedMotion) {
    assert(await request.isVisible());
    assert.equal(await demo.getByRole("button").count(), 2);
    await typing.click();
    assert.equal(await typing.getAttribute("aria-pressed"), "true");
    await voice.click();
    assert(await request.isVisible());
  } else {
    await typing.click();
    await demo.getByText(/^Make each/).waitFor();
    assert(!(await request.isVisible()));
    await voice.click();
    await demo.getByText(/one second/).waitFor();
    await demo.getByRole("button", { name: "Pause" }).click();
  }
  assert.equal(await voice.getAttribute("aria-pressed"), "true");
  assert(
    await scope.evaluate((canvas: HTMLCanvasElement) => {
      const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      return pixels.data.some((value, i) => i % 4 === 3 && value > 0);
    }),
  );
  await page.screenshot({ path: `${path}-bridge.png` });
  if (!reducedMotion) {
    await demo.getByRole("button", { name: "Resume" }).click();
    await request.waitFor();
    await demo.getByRole("button", { name: "Replay demo" }).press("Enter");
    assert.equal(await typing.getAttribute("aria-pressed"), "true");
  }
}

async function checkRecording(page: Page, title: RegExp) {
  const dialog = page.getByRole("dialog");
  await page.getByRole("link", { name: title }).click();
  await dialog.waitFor({ state: "visible" });
  await page.waitForFunction(() => {
    const movie = document.querySelector("video");
    return movie && movie.videoWidth > 0 && movie.currentTime > 0;
  });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  // The dialog unmounts its video once it has closed.
  await page.waitForFunction(() => document.querySelector("video")?.paused ?? true);
}

async function checkExamples(page: Page, path: string) {
  await page.getByRole("link", { name: "Explore features" }).click();
  await page.waitForFunction(() => {
    const section = document.getElementById("features")?.getBoundingClientRect();
    const header = document.querySelector("header")?.getBoundingClientRect();
    return section && header && Math.abs(section.top - header.bottom) < 1;
  });
  const pizza = page.getByRole("img", { name: /pizza chef/i });
  await pizza.evaluate((image: HTMLImageElement) => image.decode());
  assert(await pizza.isVisible());
  await page.screenshot({ path: `${path}-features.png` });

  await checkRecording(page, /Watch Rofoundry create a crystal/);
  await checkRecording(page, /Watch Rofoundry trace/);

  const devices = page.getByRole("group", { name: "Racing interface preview" });
  const kart = devices.getByRole("img");
  await devices.scrollIntoViewIfNeeded();
  await kart.evaluate((image: HTMLImageElement) => image.decode());
  const desktop = await kart.boundingBox();
  assert(desktop && desktop.width > desktop.height);
  const tabletButton = devices.getByRole("button", { name: "Tablet" });
  await tabletButton.click();
  assert.equal(await tabletButton.getAttribute("aria-pressed"), "true");
  const tablet = await kart.boundingBox();
  assert(tablet && tablet.width < desktop.width && tablet.width > tablet.height);
  await devices.screenshot({ path: `${path}-tablet.png` });
  await devices.getByRole("button", { name: "Phone" }).click();
  const phone = await kart.boundingBox();
  assert(phone && phone.width > 2 * phone.height && phone.width < desktop.width);
  await devices.screenshot({ path: `${path}-phone.png` });
  const boost = devices.getByRole("button", { name: /boost/i });
  const pin = devices.getByText(/Make this bigger/);
  await boost.click();
  assert(await pin.isVisible());
  await boost.click();
  assert(!(await pin.isVisible()));
}

await using browser = await chromium.launch();
const site = await preview({
  configFile: false,
  build: { outDir: "dist/client" },
  preview: { host: "127.0.0.1", port: 0 },
  logLevel: "error",
});
try {
  const url = site.resolvedUrls?.local[0];
  assert(url);
  await checkSeo(browser, url);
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
        page.on("console", (message) => {
          if (message.type() === "error") failures.push(message.text());
        });
        page.on("response", (response) => {
          if (response.status() >= 400) failures.push(response.url());
        });
        await page.goto(url);
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        await checkAccessibility(page);
        const title = page.getByRole("heading", { level: 1 });
        assert.match(await title.innerText(), /Make your own\s+Roblox game/i);
        const path = `../../.headless/site/${viewport.width}-${reducedMotion}`;
        await page.screenshot({ path: `${path}.png` });
        const how = page.getByRole("link", { name: "How it works" });
        if (await how.isVisible()) await how.click();
        else await page.goto(new URL("#request", url).href);
        await page.waitForURL(new URL("#request", url).href);
        await page.waitForFunction(() => {
          const scene = document.getElementById("request")?.getBoundingClientRect();
          return scene && Math.abs(scene.top) < 1;
        });
        await checkComposer(page, path, reducedMotion === "reduce");
        if (reducedMotion === "reduce") {
          assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
        } else {
          await checkCrossing(page, `${path}-crossing.png`);
        }
        await checkExamples(page, path);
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
        const question = page.getByRole("button", { name: "Do I need to know how to code?" });
        const answer = page.getByText(/^No\. Start with a sentence/);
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
