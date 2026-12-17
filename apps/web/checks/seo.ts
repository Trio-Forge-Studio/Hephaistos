import assert from "node:assert/strict";
import type { Browser } from "playwright-core";

export async function checkSeo(browser: Browser, url: string) {
  await using page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  assert.equal(await page.locator("h1").count(), 1);
  const title = (await page.title()).trim();
  const description = (
    await page.locator('meta[name="description"]').getAttribute("content")
  )?.trim();
  assert(title && title.length <= 60, "Expected a title of 1–60 characters");
  assert(description && description.length <= 155, "Expected a description of 1–155 characters");
  assert.equal(
    await page.locator('link[rel="canonical"]').getAttribute("href"),
    "https://rofoundry.com/",
  );

  const og = page.locator('meta[property="og:image"]');
  const twitter = page.locator('meta[name="twitter:image"]');
  assert(await og.count(), "Missing og:image");
  assert(await twitter.count(), "Missing twitter:image");
  const images = await og.or(twitter).all();
  await Promise.all(
    images.map(async (image) => {
      const content = await image.getAttribute("content");
      assert(content);
      const target = new URL(content);
      assert.equal(target.origin, "https://rofoundry.com");
      const response = await page.request.get(new URL(target.pathname + target.search, url).href);
      assert.equal(response.status(), 200, content);
      assert.match(response.headers()["content-type"] ?? "", /^image\//, content);
    }),
  );

  const script = page.locator('head script[type="application/ld+json"]');
  assert.equal(await script.count(), 1);
  const data = JSON.parse(await script.innerText());
  const graph = data["@graph"];
  assert(Array.isArray(graph));
  for (const type of ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]) {
    assert(
      graph.some((node) => node["@type"] === type),
      `Missing ${type}`,
    );
  }
  const robots = await page.request.get(new URL("/robots.txt", url).href);
  assert.equal(robots.status(), 200);
  assert((await robots.text()).includes("Sitemap: https://rofoundry.com/sitemap.xml"));
  const sitemap = await page.request.get(new URL("/sitemap.xml", url).href);
  assert.equal(sitemap.status(), 200);
  assert((await sitemap.text()).includes("<loc>https://rofoundry.com/</loc>"));
}
