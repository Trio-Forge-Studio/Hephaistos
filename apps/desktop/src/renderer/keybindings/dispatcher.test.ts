import { assert, it } from "@effect/vitest";
import { vi } from "vitest";
import { registerCommands } from "./dispatcher.ts";
import { getKeybindingRules, resetAllBindings, setBindings } from "./store.ts";

it("dispatches to the newest willing scope, respects capture and reserves Ctrl+W", () => {
  class Target extends EventTarget {
    capture = false;
    editable = false;
    closest(selector: string) {
      if (selector === "[data-keybinding-capture]") return this.capture ? this : null;
      return this.editable && selector.startsWith("input") ? this : null;
    }
  }
  const target = new Target();
  const storage = new Map<string, string>();
  vi.stubGlobal("window", target);
  vi.stubGlobal("Element", Target);
  vi.stubGlobal("document", { querySelector: () => null });
  vi.stubGlobal("localStorage", {
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const press = (key: string, extra: Partial<KeyboardEvent> = {}) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      ctrlKey: true,
      shiftKey: false,
      metaKey: false,
      altKey: false,
      ...extra,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const calls: string[] = [];
  let projectOpen = false;
  const unregister = registerCommands(
    {
      "tab.close": () => {
        calls.push("close");
      },
      "tab.next": () => {
        calls.push("next");
      },
      "tab.previous": () => {
        calls.push("previous");
      },
    },
    { context: () => ({ projectOpen }) },
  );
  const overlay = registerCommands({
    "tab.close": () => {
      calls.push("overlay");
      return false;
    },
  });
  try {
    assert.isTrue(press("w"));
    assert.isFalse(press("Tab"));
    projectOpen = true;
    assert.isTrue(press("w", { repeat: true }));
    assert.isTrue(press("Tab", { repeat: true }));
    assert.isTrue(press("Tab", { repeat: true, shiftKey: true }));
    assert.isTrue(press("w"));
    assert.deepEqual(calls, ["next", "previous", "overlay", "close"]);
    overlay();
    target.capture = true;
    assert.isTrue(press("w"));
    assert.isFalse(press("Tab"));
    target.capture = false;
    assert.isFalse(press("w", { isComposing: true }));
    const snapshot = getKeybindingRules();
    assert.strictEqual(getKeybindingRules(), snapshot);
    setBindings("tab.close", [{ key: "ctrl+q" }]);
    assert.equal(storage.get("keybindings-v1"), '{"tab.close":[{"key":"ctrl+q"}]}');
    assert.isTrue(press("w"));
    assert.isTrue(press("q"));
    setBindings("tab.close", undefined);
    assert.isFalse(press("q"));
    assert.isTrue(press("w"));
    assert.deepEqual(calls, ["next", "previous", "overlay", "close", "close", "close"]);
    setBindings("tab.close", [{ key: "m" }, { key: "shift+m" }, { key: "ctrl+m" }]);
    target.editable = true;
    assert.isFalse(press("m", { ctrlKey: false }));
    assert.isFalse(press("M", { ctrlKey: false, shiftKey: true }));
    assert.isTrue(press("m"));
    target.editable = false;
    assert.isTrue(press("m", { ctrlKey: false }));
    assert.equal(calls.length, 8);
  } finally {
    overlay();
    unregister();
    resetAllBindings();
    vi.unstubAllGlobals();
  }
});
