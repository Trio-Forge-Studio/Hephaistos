import { storyViewport, type StoryDelta, type StoryNode } from "@hephaistos/contracts";

export function createScene(initial: StoryDelta) {
  const nodes = new Map<number, StoryNode>();
  const images = new Map<string, HTMLImageElement>();
  let repaint: (() => void) | undefined;
  let order: readonly number[] = [];
  const apply = (delta: StoryDelta) => {
    for (const [uri, src] of Object.entries(delta.images ?? {})) {
      const image = new Image();
      image.addEventListener("load", () => repaint?.(), { once: true });
      images.set(uri, image);
      image.src = src;
    }
    for (const id of delta.removed) nodes.delete(id);
    for (const node of delta.nodes) nodes.set(node.id, node);
    if (delta.layers) order = delta.layers.flatMap((layer) => layer.draw);
    return order.flatMap((id) => {
      const node = nodes.get(id);
      return node?.visible && node.path !== "CoreGui.RURStory.StoryTarget" ? [node] : [];
    });
  };
  return {
    initial: apply(initial),
    apply,
    paint(canvas: HTMLCanvasElement, visible: readonly StoryNode[], highlight?: StoryNode) {
      repaint = () => draw(canvas, visible, images, highlight);
      repaint();
    },
  };
}

export function hits(nodes: readonly StoryNode[], x: number, y: number) {
  return nodes
    .filter((node) => {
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

function cssColor({
  color,
  transparency = 0,
}: {
  color: readonly number[];
  transparency?: number;
}) {
  return (
    "rgba(" +
    color.map((channel) => Math.round(channel * 255)).join(",") +
    "," +
    (1 - transparency) +
    ")"
  );
}

function fillStyle(
  ctx: CanvasRenderingContext2D,
  node: StoryNode,
  base: NonNullable<StoryNode["bg"]>,
) {
  const gradient = node.gradient;
  if (!gradient) return cssColor(base);
  const [x, y, w, h] = node.rect;
  const angle = (gradient.rotation * Math.PI) / 180;
  const u = Math.cos(angle),
    v = Math.sin(angle);
  const radius = (Math.abs(u) * w + Math.abs(v) * h) / 2;
  const cx = x + w * (0.5 + gradient.offset[0]);
  const cy = y + h * (0.5 + gradient.offset[1]);
  const fill = ctx.createLinearGradient(
    cx - radius * u,
    cy - radius * v,
    cx + radius * u,
    cy + radius * v,
  );
  const stops = new Set([...gradient.color, ...gradient.transparency].map(([t]) => t));
  for (const t of stops) {
    const sample = (keys: readonly (readonly number[])[], channel: number) => {
      const start = keys.findLast((key) => key[0]! <= t)!;
      const end = keys.find((key) => key[0]! >= t)!;
      if (start === end) return start[channel]!;
      return (
        start[channel]! +
        ((end[channel]! - start[channel]!) * (t - start[0]!)) / (end[0]! - start[0]!)
      );
    };
    fill.addColorStop(
      t,
      cssColor({
        color: base.color.map((c, i) => c * sample(gradient.color, i + 1)),
        transparency: 1 - (1 - base.transparency) * (1 - sample(gradient.transparency, 1)),
      }),
    );
  }
  return fill;
}

function draw(
  canvas: HTMLCanvasElement,
  nodes: readonly StoryNode[],
  images: ReadonlyMap<string, HTMLImageElement>,
  highlight?: StoryNode,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const description = nodes
    .map((node) => node.props?.text)
    .filter(Boolean)
    .join(" · ");
  if (canvas.textContent !== description) canvas.textContent = description;
  const { width, height } = storyViewport;
  ctx.fillStyle = "#2e2e2e";
  ctx.fillRect(0, 0, width, height);
  for (const node of nodes) {
    const [x, y, w, h] = node.rect;
    if (w <= 0 || h <= 0) continue;
    ctx.save();
    if (node.clip) {
      ctx.beginPath();
      ctx.rect(...node.clip);
      ctx.clip();
    }
    if (node.rotation) {
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate((node.rotation * Math.PI) / 180);
      ctx.translate(-x - w / 2, -y - h / 2);
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, Math.max(0, node.corner ?? 0));
    if (node.border?.size) {
      ctx.strokeStyle = cssColor(node.border);
      ctx.lineWidth = node.border.size * 2;
      ctx.stroke();
    }
    for (const stroke of node.strokes ?? []) {
      ctx.strokeStyle = cssColor(stroke);
      ctx.lineWidth = stroke.thickness * 2;
      ctx.stroke();
    }
    if (node.bg) {
      ctx.fillStyle = fillStyle(ctx, node, node.bg);
      ctx.fill();
    }
    if (node.image) {
      const image = images.get(node.image.uri);
      if (image?.naturalWidth) {
        ctx.save();
        ctx.clip();
        ctx.globalAlpha = 1 - node.image.transparency;
        const [sx, sy] = node.image.rectOffset;
        const sw = node.image.rectSize[0] || image.naturalWidth;
        const sh = node.image.rectSize[1] || image.naturalHeight;
        const scale =
          node.image.scaleType === "Fit"
            ? Math.min(w / sw, h / sh)
            : node.image.scaleType === "Crop"
              ? Math.max(w / sw, h / sh)
              : undefined;
        const dw = scale ? sw * scale : w,
          dh = scale ? sh * scale : h;
        ctx.drawImage(image, sx, sy, sw, sh, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
        ctx.restore();
      }
    }
    const text = node.text;
    if (text && node.props?.text) {
      const lines = node.props.text.split("\n");
      const align = text.xAlign === "Left" ? "left" : text.xAlign === "Right" ? "right" : "center";
      const top =
        text.yAlign === "Top"
          ? y
          : text.yAlign === "Bottom"
            ? y + h - lines.length * text.size
            : y + (h - lines.length * text.size) / 2;
      ctx.textAlign = align;
      ctx.textBaseline = "middle";
      ctx.font = text.weight + " " + text.size + "px Arial, sans-serif";
      ctx.fillStyle = fillStyle(ctx, node, text);
      lines.forEach((line, i) =>
        ctx.fillText(
          line,
          align === "left" ? x : align === "right" ? x + w : x + w / 2,
          top + (i + 0.5) * text.size,
          w,
        ),
      );
    }
    ctx.restore();
  }
  if (highlight) {
    const [x, y, w, h] = highlight.rect;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate((highlight.rotation * Math.PI) / 180);
    ctx.fillStyle = "rgba(64,171,255,.2)";
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = "#4cb3ff";
    ctx.lineWidth = 2;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }
}
