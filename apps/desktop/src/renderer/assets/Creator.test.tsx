import { RegistryContext } from "@effect/atom-react";
import { ProjectId, type Asset, type AssetSample, type Project } from "@hephaistos/contracts";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, onTestFinished, vi } from "vitest";
import { clock, waveform } from "./AudioPlayer.tsx";
import { Creator } from "./Creator.tsx";
import {
  creatorState,
  generateBatch,
  makeRequest,
  maxKept,
  saveItems,
  sessionFor,
  sessionKey,
  startCreation,
  toggleKept,
} from "./creatorState.ts";
import type { AssetsApi } from "./useAssets.ts";

function project(): Project {
  return {
    id: ProjectId.make(crypto.randomUUID()),
    name: "Test game",
    folder: "test-game",
    icon: { kind: "automatic" },
    defaultModel: null,
    defaultProvider: null,
    defaultEffort: null,
    createdAt: "2026-01-01",
  };
}

function sample(overrides: Partial<AssetSample> = {}): AssetSample {
  return {
    id: crypto.randomUUID(),
    kind: "thumbnail",
    name: "Lisbon",
    prompt: "Cliffside port",
    generator: "local",
    model: "local-art",
    seed: 1,
    mime: "image/png",
    preview: "",
    sha256: "a".repeat(64),
    bytes: 42,
    createdAt: "2026-01-01",
    ...overrides,
  };
}

function asset(source: AssetSample, version: number): Asset {
  return {
    id: crypto.randomUUID(),
    kind: source.kind,
    name: source.name,
    favorite: true,
    revisions: [{ ...source, version, status: "accepted" }],
  };
}

function setup() {
  const game = project();
  const registry = AtomRegistry.make();
  onTestFinished(() => registry.dispose());
  const atom = creatorState(game.id);
  const api: AssetsApi = {
    assets: [],
    loading: false,
    error: "",
    generate: vi.fn(),
    save: vi.fn(),
    favorite: vi.fn(),
    accept: vi.fn(),
    file: vi.fn(),
    upload: vi.fn(),
    refresh: vi.fn(),
  };
  const render = () =>
    renderToStaticMarkup(
      <RegistryContext.Provider value={registry}>
        <Creator project={game} api={api} active start={null} onCatalog={vi.fn()} />
      </RegistryContext.Provider>,
    );
  return { registry, atom, render, api };
}

it("offers the offline and optional generators on an empty board without preloading files", () => {
  const { render, api } = setup();
  const html = render();
  expect(html).toContain("Your first batch will appear here");
  expect(html).toContain("Local preset");
  expect(html.match(/data-slot="select-trigger"/g)).toHaveLength(2);
  expect(html).toContain("4 results");
  expect(html).not.toContain("<select");
  expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled[^>]*>/);
  expect(html).not.toContain("<img");
  expect(api.file).not.toHaveBeenCalled();
  expect(api.generate).not.toHaveBeenCalled();
});

it("keeps a project's batch, selection and shortlist after returning to the panel", () => {
  const { atom, registry, render } = setup();
  const state = registry.get(atom);
  const thumbnail = sample({
    preview: "data:image/png;base64,iVBORw0KGgo=",
  });
  registry.set(atom, {
    ...state,
    sessions: {
      thumbnail: {
        ...sessionFor(state),
        prompt: thumbnail.prompt,
        batches: [{ prompt: thumbnail.prompt, results: [thumbnail] }],
        selected: thumbnail.id,
        kept: [thumbnail],
      },
    },
  });
  expect(render()).toContain("Batch 1");
  const music = startCreation(registry.get(atom), { kind: "music", nonce: 1 });
  registry.set(atom, music);
  expect(render()).toContain("Describe the music, tempo and mood");
  expect(render()).not.toContain(thumbnail.preview);
  registry.set(atom, startCreation(music, { kind: "thumbnail", nonce: 2 }));
  const reopened = render();
  expect(reopened).toContain(thumbnail.preview);
  expect(reopened).toContain("View kept variation Lisbon");
  expect(reopened).toContain(thumbnail.prompt);
  expect(sessionFor(registry.get(creatorState(project().id))).kept).toEqual([]);
});

it("prepares revision inputs from the selected version and saves only one replacement", () => {
  const { registry, atom } = setup();
  const original = sample();
  const target = asset(original, 3);
  const state = startCreation(registry.get(atom), { kind: "thumbnail", nonce: 1, asset: target });
  const revision = sessionFor(state);
  expect(sessionKey(state)).toBe(`${target.id}:3`);
  expect(revision.selected).toBe(original.id);
  expect(revision.reference?.id).toBe(original.id);
  expect(revision.kept).toEqual([]);

  const first = sample();
  const second = sample();
  const kept = toggleKept(revision, first, true);
  const replacement = toggleKept({ ...revision, kept }, second, true);
  expect(saveItems(replacement, [target], state.revision)).toEqual([
    { sampleId: second.id, name: target.name, previous: { assetId: target.id, version: 3 } },
  ]);
});

it("sends a pinned local image reference and trims the prompt for the selected batch size", () => {
  const { registry, atom } = setup();
  const ref = sample();
  const session = {
    ...sessionFor(registry.get(atom)),
    prompt: "  Coast at sunrise  ",
    count: 8 as const,
    selected: sample().id,
    reference: ref,
  };
  expect(makeRequest("thumbnail", session)).toEqual({
    kind: "thumbnail",
    generator: "local",
    count: 8,
    prompt: "Coast at sunrise",
    reference: ref.id,
  });
  expect(makeRequest("thumbnail", { ...session, generator: "openai" }).reference).toBe(ref.id);
  expect(makeRequest("music", session)).not.toHaveProperty("reference");
});

it.each(["thumbnail", "image", "icon"] as const)(
  "keeps the ChatGPT choice when revising a %s and stops at plan limits",
  async (kind) => {
    const { registry, atom, render } = setup();
    const source = sample({ kind, generator: "chatgpt" });
    const state = startCreation(registry.get(atom), { kind, nonce: 1, asset: asset(source, 1) });
    registry.set(atom, state);
    expect(render()).toContain("Uses your ChatGPT plan through Codex");
    const session = sessionFor(state);
    expect(session).toMatchObject({ generator: "chatgpt", count: 1, reference: null });
    const request = makeRequest(kind, { ...session, reference: source, count: 4 });
    const generate = vi.fn().mockRejectedValue(new Error("Plan limit reached"));
    const batch = await generateBatch(request, generate);
    expect(generate).toHaveBeenCalledExactlyOnceWith({
      kind,
      generator: "chatgpt",
      prompt: source.prompt,
      reference: source.id,
      count: 1,
    });
    expect(batch.error).toBe("Plan limit reached");
  },
);

it("keeps successful paid results and stops at the first provider error", async () => {
  const first = sample({ generator: "openai" });
  const generate = vi
    .fn()
    .mockResolvedValueOnce([first])
    .mockRejectedValue(new Error("Quota reached"));
  const result = await generateBatch(
    { kind: "thumbnail", generator: "openai", prompt: first.prompt, count: 4 },
    generate,
  );
  expect(result.results).toEqual([first]);
  expect(result.error).toContain("1 of 4");
  expect(generate).toHaveBeenCalledTimes(2);
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ count: 1 }));
});

it("allocates draft names within the contract and never keeps an already saved variation", () => {
  const { registry, atom } = setup();
  const first = sample({ name: "A".repeat(96) });
  const second = sample({ name: first.name.toLowerCase() });
  const third = sample({ name: first.name.toLowerCase() });
  const drafts = saveItems([second, third], [asset(first, 1)], null);
  expect(drafts).toEqual([
    { sampleId: second.id, name: "a".repeat(94) + " 2" },
    { sampleId: third.id, name: "a".repeat(94) + " 3" },
  ]);
  const session = sessionFor(registry.get(atom));
  expect(toggleKept({ ...session, saved: [first.id] }, first, false)).toEqual([]);
  const kept = Array.from({ length: maxKept }, () => sample());
  expect(toggleKept({ ...session, kept }, second, false)).toBe(kept);
  expect(toggleKept({ ...session, kept }, kept[0]!, false)).toHaveLength(maxKept - 1);
});

it("offers a direct save for one music take and a shortlist for a batch", () => {
  const { registry, atom, render, api } = setup();
  const music = startCreation(registry.get(atom), { kind: "music", nonce: 1 });
  registry.set(atom, music);
  const empty = render();
  expect(empty).toContain("Cozy village");
  expect(empty).not.toContain("Kept variations");
  const take = sample({
    kind: "music",
    name: "Village",
    mime: "audio/mpeg",
    generator: "elevenlabs",
  });
  const session = {
    ...sessionFor(music),
    selected: take.id,
    batches: [{ prompt: take.prompt, results: [take] }],
  };
  registry.set(atom, { ...music, sessions: { music: session } });
  const single = render();
  expect(single).toContain("Save to catalog");
  expect(single).toContain("Take 1 · ElevenLabs · MP3");
  expect(single).toContain('aria-label="Seek"');
  expect(single).toContain('aria-label="Loop"');
  expect(single).not.toContain("Variation filmstrip");
  expect(single).not.toContain("Audio takes");
  const other = { ...take, id: crypto.randomUUID() };
  registry.set(atom, {
    ...music,
    sessions: {
      music: {
        ...session,
        kept: [take],
        batches: [{ prompt: take.prompt, results: [take, other] }],
      },
    },
  });
  const multiple = render();
  expect(multiple).toContain("Save kept (1)");
  expect(multiple).toContain('aria-label="Audio takes"');
  expect(multiple).toContain("Take 2");
  expect(api.file).not.toHaveBeenCalled();
});

it("uses the original audio as a comparison without offering to save it again", () => {
  const { registry, atom, render } = setup();
  const source = sample({ kind: "sound", mime: "audio/mpeg" });
  const revision = startCreation(registry.get(atom), {
    kind: "sound",
    nonce: 1,
    asset: asset(source, 2),
  });
  registry.set(atom, revision);
  expect(sessionFor(revision)).toMatchObject({
    generator: "elevenlabs",
    count: 1,
    reference: null,
  });
  expect(render()).toContain("Original · Local preset · MP3");
  expect(render()).not.toContain("Save revision");
  const next = { ...source, id: crypto.randomUUID() };
  registry.set(atom, {
    ...revision,
    sessions: {
      [sessionKey(revision)]: {
        ...sessionFor(revision),
        selected: next.id,
        batches: [{ prompt: next.prompt, results: [next] }],
      },
    },
  });
  const html = render();
  expect(html).toContain("Save revision");
  expect(html).not.toContain("Save kept");
});

it("preserves peaks in both channels and displays elapsed minutes", () => {
  const left = new Float32Array(360);
  const right = new Float32Array(360);
  left[1] = -1;
  right[359] = 0.5;
  const path = waveform([left, right]);
  expect(path).toMatch(/^M2 4v92/);
  expect(path).toMatch(/M718 27v46$/);
  expect(waveform([new Float32Array(360)])).not.toMatch(/NaN|Infinity/);
  expect(clock(69.95)).toBe("1:09");
});

it("reserves the interactive model viewer for the focused variation", () => {
  const { registry, atom, render, api } = setup();
  const model = startCreation(registry.get(atom), { kind: "model", nonce: 1 });
  registry.set(atom, model);
  expect(render()).toContain("Crystals");
  const one = sample({
    kind: "model",
    generator: "blender",
    mime: "model/fbx",
    name: "Crystal cluster",
  });
  const two = { ...one, id: crypto.randomUUID() };
  const session = {
    ...sessionFor(model),
    batches: [{ prompt: one.prompt, results: [one, two] }],
    selected: one.id,
    kept: [two],
  };
  registry.set(atom, { ...model, sessions: { model: session } });
  const html = render();
  expect(html.match(/<canvas/g)).toHaveLength(1);
  expect(html).toContain("Expand preview");
  expect(html).toContain("Save to catalog");
  expect(html).toContain('aria-expanded="false"');
  registry.set(atom, { ...model, sessions: { model: { ...session, board: true } } });
  expect(render()).not.toContain("<canvas");
  expect(api.file).not.toHaveBeenCalled();
});

it("picks the 3D generator from the model picker alone and offers one result", () => {
  const { atom, registry, render } = setup();
  const source = sample({ kind: "model", generator: "agent", mime: "model/fbx" });
  const state = startCreation(registry.get(atom), {
    kind: "model",
    nonce: 1,
    asset: asset(source, 1),
  });
  const session = sessionFor(state);
  expect(session.count).toBe(1);
  registry.set(atom, state);
  const html = render();
  expect(html).toContain('aria-label="3D model"');
  expect(html).not.toContain('aria-label="Generator"');
  expect(html).toContain("Describe a crate");
  expect(html).not.toContain("default for threads");
  const model = { provider: "claude", model: "custom", effort: "high" } as const;
  expect(makeRequest("model", session, model)).toMatchObject({ model, generator: "agent" });
  const presets = makeRequest("model", session);
  expect(presets).toMatchObject({ generator: "blender" });
  expect(presets).not.toHaveProperty("model");
  expect(makeRequest("sound", { ...session, generator: "elevenlabs" }, model)).not.toHaveProperty(
    "model",
  );
});
