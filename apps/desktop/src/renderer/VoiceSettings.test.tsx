import { RegistryProvider } from "@effect/atom-react";
import type { SpeechModelState } from "@hephaistos/contracts";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { speechStatusAtom } from "./speech/status.ts";
import { VoiceSettings } from "./VoiceSettings.tsx";

const model = { id: "parakeet-unified-en-0.6b", name: "Parakeet", bytes: 731_000_000 } as const;

function render(download: SpeechModelState) {
  return renderToStaticMarkup(
    <RegistryProvider
      initialValues={[[speechStatusAtom, AsyncResult.success({ model, download, device: null })]]}
    >
      <VoiceSettings />
    </RegistryProvider>,
  ).replaceAll("<!-- -->", "");
}

function announced(download: SpeechModelState) {
  return [
    ...render(download).matchAll(/role="(?:status|alert)"[^>]*>([\s\S]*?)<\/(?:p|span)>/g),
  ].map(([, text = ""]) => text.replace(/<[^>]+>/g, "").trim());
}

const downloading = (received: number): SpeechModelState => ({
  state: "downloading",
  received,
  total: 731_000_000,
});

it("announces the start, failure and finish of a download, not each step of its progress", () => {
  expect(announced(downloading(10_000_000))).toEqual(["Downloading."]);
  expect(announced(downloading(500_000_000))).toEqual(["Downloading."]);
  expect(announced({ state: "ready" })).toEqual(["Ready."]);
  expect(announced({ state: "failed", message: "The network dropped." })).toEqual([
    "The download failed. The network dropped.",
  ]);
  expect(announced({ state: "missing" })).toEqual(["Not downloaded."]);
});

it("shows the progress in the progress bar and in the text beside it", () => {
  const html = render(downloading(500_000_000));
  expect(html).toContain('aria-valuenow="500000000"');
  expect(html).toContain("500 of 731 MB.");
});
