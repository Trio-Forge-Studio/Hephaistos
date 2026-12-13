import type { StoryNode, StoryControl } from "@hephaistos/contracts";

export function hits(nodes: readonly StoryNode[], x: number, y: number) {
  return nodes
    .filter((node) => {
      if (!node.visible || node.path === "CoreGui.RURStory.StoryTarget") return false;
      if (node.clip) {
        const [left, top, w, h] = node.clip;
        if (x < left || y < top || x >= left + w || y >= top + h) return false;
      }
      const [left, top, w, h] = node.rect;
      const dx = x - left - w / 2;
      const dy = y - top - h / 2;
      const angle = (node.rotation * Math.PI) / 180;
      const a = Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle));
      const b = Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle));
      const radius = Math.min(node.corner ?? 0, w / 2, h / 2);
      return (
        a < w / 2 &&
        b < h / 2 &&
        Math.hypot(Math.max(0, a - w / 2 + radius), Math.max(0, b - h / 2 + radius)) <= radius
      );
    })
    .toReversed();
}

export function pick(nodes: readonly StoryNode[], x: number, y: number) {
  return hits(nodes, x, y)[0];
}

export type Selection = {
  id: string;
  target: StoryNode;
  layers: readonly StoryNode[];
  x: number;
  y: number;
};

export type StoryComment = {
  selection: Selection;
  message: string;
  viewport: { width: number; height: number };
  controls: readonly StoryControl[];
};

export function pathOf(node: StoryNode) {
  return node.path.replace(/^CoreGui\.RURStory\.StoryTarget\./, "");
}

function describe({ selection: { target }, message, viewport, controls }: StoryComment) {
  const { width, height } = viewport;
  return [
    pathOf(target) +
      " (" +
      target.class +
      ") at [" +
      target.rect.map(Math.round).join(", ") +
      "] in " +
      width +
      "×" +
      height,
    target.props?.text && "Text " + JSON.stringify(target.props.text),
    ...controls.map((c) => c.path.join(".") + " = " + JSON.stringify(c.value)),
    message,
  ]
    .filter(Boolean)
    .join("\n");
}

export function appendStoryComments(
  previous: string | undefined,
  story: string,
  comments: readonly StoryComment[],
) {
  const context = ["Story " + story, ...comments.map(describe)].join("\n\n");
  return previous ? previous + "\n\n" + context : context;
}
