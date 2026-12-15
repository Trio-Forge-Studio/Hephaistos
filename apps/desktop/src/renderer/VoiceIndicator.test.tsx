import { RegistryProvider } from "@effect/atom-react";
import { DictationId } from "@hephaistos/contracts";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DraftKey } from "./drafts.ts";
import {
  dictationAtom,
  dictationControlAtom,
  Dictation,
  type DictationDriver,
  type DictationView,
} from "./speech/dictation.ts";
import {
  defaultVoicePreferences,
  setVoicePreferences,
  voicePreferencesAtom,
  type VoicePreferences,
} from "./speech/preferences.ts";
import { DictationButton, indicatorMode, useVoicePlate, VoiceIsland } from "./VoiceIndicator.tsx";

const mine: DraftKey = "draft:mine";
const other: DraftKey = "draft:other";
const preview = { committed: "", tentative: "" };
const view = (
  phase: "starting" | "recording" | "finishing" | "cleaning",
  target: DraftKey = mine,
): DictationView => ({
  jobs: [{ id: DictationId.make(crypto.randomUUID()), phase, target, preview }],
  failure: null,
});
const idle: DictationView = { jobs: [], failure: null };
const driver: DictationDriver = {
  now: () => 0,
  delay: () => Promise.resolve(),
  dictate: () => Stream.empty,
  send: () => Effect.void,
  finish: () => Effect.void,
  warm: Effect.void,
  prepare: () => Promise.resolve(),
  capture: () => Promise.reject(new Error("No microphone in a test.")),
  model: () => "ready",
  keep: () => undefined,
  words: () => [],
  cleaner: () => "off",
  clean: () => Effect.succeed(""),
};

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: { setItem: (key: string, value: string) => storage.set(key, value) },
  });
  setVoicePreferences(defaultVoicePreferences);
});

function Plate({ draftKey }: { draftKey: DraftKey }) {
  const island = useVoicePlate(draftKey, "island");
  const composer = useVoicePlate(draftKey, "composer");
  const plate = island ?? composer;
  return (
    <i data-plate={plate ? `${island ? "island" : "composer"} ${plate.mode} ${plate.look}` : ""} />
  );
}

function render(dictation: DictationView, node: React.ReactNode) {
  const control = new Dictation(driver, () => undefined);
  return renderToStaticMarkup(
    <RegistryProvider
      initialValues={[
        [dictationAtom, dictation],
        [dictationControlAtom, control],
      ]}
    >
      {node}
    </RegistryProvider>,
  );
}

const shown = (dictation: DictationView, preferences: Partial<VoicePreferences> = {}) => {
  setVoicePreferences(preferences);
  return render(dictation, <Plate draftKey={mine} />).match(/data-plate="([^"]*)"/)?.[1];
};

describe("indicatorMode", () => {
  it("listens while its composer records, though an earlier text still cleans", () => {
    const both: DictationView = {
      jobs: [...view("cleaning").jobs, ...view("recording").jobs],
      failure: null,
    };
    expect(indicatorMode(both, mine)).toBe("listening");
  });

  it("listens while the microphone starts and records, and processes after", () => {
    expect(indicatorMode(idle, mine)).toBeNull();
    expect(indicatorMode(view("starting"), mine)).toBe("listening");
    expect(indicatorMode(view("recording"), mine)).toBe("listening");
    expect(indicatorMode(view("finishing"), mine)).toBe("processing");
    expect(indicatorMode(view("cleaning"), mine)).toBe("processing");
  });

  it("shows only in the composer that dictates", () => {
    expect(indicatorMode(view("recording", other), mine)).toBeNull();
  });
});

describe("VoiceIndicator", () => {
  it("follows the chosen position and look", () => {
    expect(shown(view("recording"))).toBe("island listening dashes");
    expect(shown(view("recording"), { position: "composer", look: "dots" })).toBe(
      "composer listening dots",
    );
    expect(shown(view("finishing"), { position: "island" })).toBe("island processing dots");
    expect(shown(view("recording", other))).toBe("");
    expect(shown(idle)).toBe("");
  });

  it("is a decorative island on the composer's border", () => {
    const html = render(view("recording"), <VoiceIsland draftKey={mine} />);
    expect(html).toContain('data-position="island"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("<canvas>");
    expect(render(view("recording", other), <VoiceIsland draftKey={mine} />)).toBe("");
    setVoicePreferences({ position: "composer" });
    expect(render(view("recording"), <VoiceIsland draftKey={mine} />)).toBe("");
  });

  it("hears a change of preferences while it shows", () => {
    const registry = AtomRegistry.make();
    const seen: string[] = [];
    registry.subscribe(
      voicePreferencesAtom,
      (preferences) => seen.push(`${preferences.position} ${preferences.look}`),
      { immediate: true },
    );
    setVoicePreferences({ look: "dots" });
    setVoicePreferences({ position: "composer" });
    expect(seen).toEqual(["island dashes", "island dots", "composer dots"]);
  });
});

describe("DictationButton", () => {
  const button = (dictation: DictationView, preferences: Partial<VoicePreferences> = {}) => {
    setVoicePreferences(preferences);
    const html = render(dictation, <DictationButton draftKey={mine} disabled={false} />);
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(1);
    return { tag: buttons[0]!, html };
  };

  it("stays one Dictate toggle button when the plate replaces the mic in the composer", () => {
    const rest = button(idle, { position: "composer" });
    expect(rest.tag).toContain('class="thread-mic"');
    expect(rest.tag).toContain('aria-label="Dictate"');
    expect(rest.tag).toContain('aria-pressed="false"');
    expect(rest.html).not.toContain("<canvas");

    const recording = button(view("recording"), { position: "composer" });
    expect(recording.tag).toContain('class="voice-plate"');
    expect(recording.tag).toContain('aria-label="Dictate"');
    expect(recording.tag).toContain('aria-pressed="true"');
    expect(recording.tag).toContain('aria-description="Stop dictation"');
    expect(recording.html).toContain("<canvas>");
  });

  it("offers to insert the text without cleanup while it cleans", () => {
    for (const position of ["island", "composer"] as const) {
      const { tag } = button(view("cleaning"), { position, cleanup: true });
      expect(tag).toContain('aria-pressed="true"');
      expect(tag).toContain('aria-description="Insert without cleanup"');
    }
    expect(button(view("finishing"), { cleanup: true }).tag).toContain(
      'aria-description="Insert without cleanup"',
    );
    expect(button(view("finishing"), { cleanup: false }).tag).toContain(
      'aria-description="Transcribing"',
    );
  });

  it("stays a plain mic in a composer whose neighbour dictates", () => {
    const { tag } = button(view("recording", other), { position: "composer" });
    expect(tag).toContain('class="thread-mic"');
    expect(tag).toContain('aria-pressed="false"');
  });
});
