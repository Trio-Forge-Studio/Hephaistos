import assert from "node:assert/strict";
import axe from "axe-core";
import type { Locator, Page } from "playwright-core";

declare global {
  interface Window {
    axe: typeof axe;
  }
}

async function waitForVisibleFocus(control: Locator) {
  await control
    .page()
    .waitForFunction(
      (element) => {
        const style = getComputedStyle(element);
        return (
          element.matches(":focus-visible") &&
          element.checkVisibility({ opacityProperty: true }) &&
          style.outlineStyle !== "none" &&
          parseFloat(style.outlineWidth) >= 2
        );
      },
      await control.elementHandle(),
      { timeout: 1000 },
    )
    .catch(() => assert.fail(`Expected visible keyboard focus on ${String(control)}`));
}

async function settleDialogAnimations(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      [...document.querySelectorAll("[data-slot=dialog-overlay], [data-slot=dialog-content]")]
        .flatMap((element) => element.getAnimations())
        .map((animation) => animation.finished),
    ),
  );
}

export async function checkAccessibility(page: Page) {
  const url = page.url();
  await page.addScriptTag({ content: axe.source });
  const scan = async (state: string) => {
    const issues = await page.evaluate(async () => {
      const result = await window.axe.run({
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"],
        },
      });
      return result.violations.map(({ id, nodes }) => ({
        id,
        targets: nodes.map((node) => node.target),
      }));
    });
    assert.deepEqual(issues, [], state);
  };
  await scan("load");
  assert.equal(await page.getByRole("banner").count(), 1);
  assert.equal(await page.getByRole("main").count(), 1);
  assert.equal(await page.getByRole("contentinfo").count(), 1);
  assert.equal(await page.getByRole("navigation").count(), 1);
  assert.equal(await page.getByRole("navigation", { name: "Main" }).count(), 1);
  const levels = await page
    .getByRole("heading")
    .evaluateAll((headings) => headings.map((h) => Number(h.tagName.slice(1))));
  assert.equal(levels.filter((level) => level === 1).length, 1);
  assert(levels.every((level, i) => level <= (levels[i - 1] ?? 0) + 1));
  const key = (name: string) => page.keyboard.press(name);
  await key("Tab");
  await waitForVisibleFocus(page.getByRole("link", { name: "Skip to content" }));
  await key("Enter");
  await page.waitForURL(new URL("#main", url).href);
  await key("Tab");
  await waitForVisibleFocus(page.locator("#main").getByRole("link", { name: "Get Rofoundry" }));
  await key("Tab");
  await waitForVisibleFocus(page.getByRole("link", { name: "Explore features" }));
  await key("Tab");
  const typing = page.getByRole("button", { name: "Show typing" });
  await waitForVisibleFocus(typing);
  await key("Space");
  assert.equal(await typing.getAttribute("aria-pressed"), "true");
  await key("Tab");
  const voice = page.getByRole("button", { name: "Show voice input" });
  await waitForVisibleFocus(voice);
  await key("Enter");
  assert.equal(await voice.getAttribute("aria-pressed"), "true");

  const recording = page.getByRole("link", { name: /Watch Rofoundry create a crystal/ });
  await recording.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  await settleDialogAnimations(page);
  await scan("recording");
  const close = dialog.getByRole("button", { name: "Close" });
  await waitForVisibleFocus(close);
  await key("Shift+Tab");
  await dialog.locator("video:focus").waitFor();
  await close.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await waitForVisibleFocus(recording);

  const devices = page.getByRole("group", { name: "Screen" });
  await devices.getByRole("button", { name: "Desktop" }).press("ArrowRight");
  const tablet = devices.getByRole("button", { name: "Tablet" });
  await waitForVisibleFocus(tablet);
  await key("Space");
  assert.equal(await tablet.getAttribute("aria-pressed"), "true");
  await key("ArrowLeft");
  await key("Enter");
  const question = page.getByRole("button", { name: "Do I need to know how to code?" });
  await question.press("Space");
  await page.getByText(/^No\. Start with a sentence/).waitFor();
  await waitForVisibleFocus(question);
  await scan("FAQ");
  await key("Enter");
  assert.equal(await question.getAttribute("aria-expanded"), "false");
  await page.goto(url);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
}
