import type { GameMap } from "@hephaistos/contracts";

export type Point = { x: number; y: number };
export type GraphNode = Point & {
  id: string;
  name: string;
  group: string;
  kind: "game" | "group" | "feature";
  description: string;
  parent: string | null;
  color: number;
};

export function layoutFeatures(features: GameMap["features"], name: string) {
  const root: GraphNode = {
    id: ":game",
    name,
    group: "",
    kind: "game",
    description: "",
    parent: null,
    color: -1,
    x: 0,
    y: 0,
  };
  const nodes = [root];
  const groups = [...Map.groupBy(features, (feature) => feature.group)].toSorted(([a], [b]) =>
    a.localeCompare(b),
  );
  const slots = features.length + groups.length;
  const step = (2 * Math.PI) / slots;
  const stagger = slots > 17;
  const radius = Math.max(490, (stagger ? 99 : 172) / step, groups.length * 52);
  const orbit = (angle: number, distance: number) => ({
    x: Math.cos(angle) * radius * distance,
    y: Math.sin(angle) * radius * distance * 0.47,
  });
  let start = groups.length === 1 ? -Math.PI : -Math.PI / 2;
  for (const [color, [group, items]] of groups.entries()) {
    const span = step * (items.length + 1);
    const center = start + span / 2;
    const hub: GraphNode = {
      id: ":group:" + group,
      kind: "group",
      group,
      name: group,
      color,
      parent: root.id,
      description: "",
      ...orbit(center, 0.56),
    };
    nodes.push(hub);
    const spacing = Math.min(step, Math.PI / 3);
    for (const [index, feature] of items.entries()) {
      const angle = center + spacing * (index - (items.length - 1) / 2);
      const distance = stagger ? (index % 2 ? 1.24 : 0.96) : 1;
      nodes.push({ ...feature, kind: "feature", parent: hub.id, color, ...orbit(angle, distance) });
    }
    start += span;
  }
  return { nodes, groups: groups.length, ...graphBounds(nodes) };
}

export function graphBounds(nodes: readonly Point[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const { x, y } of nodes) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const left = minX - 93;
  const right = maxX + 93;
  const top = minY - 42;
  const bottom = maxY + 68;
  return {
    width: right - left,
    height: bottom - top,
    center: { x: (left + right) / 2, y: (top + bottom) / 2 },
  };
}

export type Camera = Point & { scale: number };

export function zoomAt(camera: Camera, point: Point, scale: number): Camera {
  const ratio = scale / camera.scale;
  return {
    scale,
    x: point.x + (camera.x - point.x) * ratio,
    y: point.y + (camera.y - point.y) * ratio,
  };
}
