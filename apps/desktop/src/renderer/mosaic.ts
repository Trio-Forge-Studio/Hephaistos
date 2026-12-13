type Axis = "x" | "y";
type Split = {
  readonly axis: Axis;
  readonly first: Layout;
  readonly second: Layout;
  readonly ratio: number;
};
export type Layout = string | Split;

export function mosaic(ids: readonly string[], axis: Axis = "x"): Layout {
  if (!ids.length) throw new RangeError("A mosaic needs a panel");
  if (ids.length === 1) return ids[0]!;
  const middle = Math.floor(ids.length / 2);
  const next = axis === "x" ? "y" : "x";
  return {
    axis,
    first: mosaic(ids.slice(0, middle), next),
    second: mosaic(ids.slice(middle), next),
    ratio: ids.length === 3 && axis === "x" ? 0.54 : 0.5,
  };
}

export function panelIds(layout: Layout): readonly string[] {
  if (typeof layout === "string") return [layout];
  return [...panelIds(layout.first), ...panelIds(layout.second)];
}

function replace(layout: Layout, target: Layout, next: Layout): Layout {
  if (layout === target) return next;
  if (typeof layout === "string") return layout;
  return {
    ...layout,
    first: replace(layout.first, target, next),
    second: replace(layout.second, target, next),
  };
}

export function replacePanel(layout: Layout, id: string, newId: string): Layout {
  return replace(layout, id, newId);
}

export function splitPanel(layout: Layout, id: string, newId: string, axis: Axis): Layout {
  return replace(layout, id, mosaic([id, newId], axis));
}

export function addPanel(layout: Layout, id: string): Layout {
  let slot = layout;
  let axis: Axis = "x";
  while (typeof slot !== "string") {
    axis = slot.axis === "x" ? "y" : "x";
    slot = panelIds(slot.first).length < panelIds(slot.second).length ? slot.first : slot.second;
  }
  return splitPanel(layout, slot, id, axis);
}

export function removePanel(layout: Layout, id: string): Layout {
  if (typeof layout === "string") return layout;
  if (layout.first === id) return layout.second;
  if (layout.second === id) return layout.first;
  return {
    ...layout,
    first: removePanel(layout.first, id),
    second: removePanel(layout.second, id),
  };
}

export type Zone = "left" | "right" | "above" | "below" | "swap";

export function movePanel(layout: Layout, from: string, to: string, zone: Zone): Layout {
  if (from === to) return layout;
  if (zone === "swap") {
    if (typeof layout === "string") return layout === from ? to : layout === to ? from : layout;
    return {
      ...layout,
      first: movePanel(layout.first, from, to, zone),
      second: movePanel(layout.second, from, to, zone),
    };
  }
  const axis = zone === "left" || zone === "right" ? "x" : "y";
  const pair = zone === "left" || zone === "above" ? [from, to] : [to, from];
  return replace(removePanel(layout, from), to, mosaic(pair, axis));
}

const gap = 10;

function minimum(layout: Layout, axis: Axis): number {
  if (typeof layout === "string") return axis === "x" ? 300 : 252;
  const first = minimum(layout.first, axis);
  const second = minimum(layout.second, axis);
  return layout.axis === axis ? first + gap + second : Math.max(first, second);
}

type Rect = { left: number; top: number; width: number; height: number };
export type Divider = {
  key: string;
  rect: Rect;
  split: Split;
  min: number;
  max: number;
  position: number;
  extent: number;
};

export function resize(layout: Layout, divider: Divider, position: number): Layout {
  const ratio = Math.max(divider.min, Math.min(divider.max, position)) / divider.extent;
  return replace(layout, divider.split, { ...divider.split, ratio });
}

export function geometry(layout: Layout, width: number, height: number) {
  const panels = new Map<string, Rect>();
  const dividers: Divider[] = [];
  function place(node: Layout, rect: Rect, key: string) {
    if (typeof node === "string") {
      panels.set(node, rect);
      return;
    }
    const horizontal = node.axis === "x";
    const length = horizontal ? "width" : "height";
    const start = horizontal ? "left" : "top";
    const extent = rect[length] - gap;
    const min = minimum(node.first, node.axis);
    const max = extent - minimum(node.second, node.axis);
    const position = Math.max(min, Math.min(max, Math.round(extent * node.ratio)));
    const edge = rect[start] + position;
    dividers.push({
      key,
      split: node,
      rect: { ...rect, [start]: edge, [length]: gap },
      min,
      max,
      position,
      extent,
    });
    place(node.first, { ...rect, [length]: position }, key + "0");
    place(node.second, { ...rect, [start]: edge + gap, [length]: extent - position }, key + "1");
  }
  const size = {
    width: Math.max(width, minimum(layout, "x")),
    height: Math.max(height, minimum(layout, "y")),
  };
  place(layout, { left: 0, top: 0, ...size }, "");
  return { panels, dividers, size };
}
