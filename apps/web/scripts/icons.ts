import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const assets = new URL("../public/", import.meta.url);
const svg = await readFile(new URL("favicon.svg", assets), "utf8");
await using browser = await chromium.launch();
await Promise.all(
  [32, 180, 192, 512].map(async (size) => {
    await using page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(
      `<style>body{margin:0;background:#151514}svg{display:block;width:100%}</style>${svg}`,
    );
    const name = size === 180 ? "apple-touch-icon" : `favicon-${size}`;
    await page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, assets)) });
  }),
);
