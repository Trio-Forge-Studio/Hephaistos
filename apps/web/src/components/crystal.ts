/**
 * A low-poly crystal cluster on a rock, drawn as flat-shaded SVG polygons. The website shows it in
 * place of the hub's WebGL model preview, so it needs no 3D library.
 */

type Vec = readonly [number, number, number];
type Rgb = readonly [number, number, number];
type Face = { id: number; points: Vec[]; color: Rgb; gloss: number; normal: Vec };

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec) => scale(a, 1 / Math.hypot(...a));
const mean = (points: readonly Vec[]) =>
  scale(points.reduce<Vec>(add, [0, 0, 0]), 1 / points.length);

/** A deterministic random source, so the prerendered page and the browser draw the same model. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Turns each face of a convex piece outward, so back faces can be culled. */
function piece(faces: Vec[][], color: Rgb, gloss: number): Face[] {
  const center = mean(faces.flat());
  return faces.map((points) => {
    let normal = unit(cross(sub(points[1]!, points[0]!), sub(points[2]!, points[0]!)));
    if (dot(normal, sub(mean(points), center)) < 0) {
      points = points.toReversed();
      normal = scale(normal, -1);
    }
    return { id: 0, points, color, gloss, normal };
  });
}

const ROCK: Rgb = [74, 88, 106];
const CRYSTAL: Rgb = [196, 158, 242];

function rock(next: () => number) {
  const sides = 7;
  const bottom: Vec[] = [];
  const top: Vec[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = ((i + next() * 0.5) / sides) * 2 * Math.PI;
    const wide = 1 + (next() - 0.5) * 0.22;
    bottom.push([Math.cos(angle) * 1.05 * wide, 0, Math.sin(angle) * 0.9 * wide]);
    const narrow = 0.74 + (next() - 0.5) * 0.18;
    top.push([Math.cos(angle) * narrow, 0.34 + next() * 0.1, Math.sin(angle) * 0.78 * narrow]);
  }
  const peak: Vec = [0, 0.47, 0];
  const faces: Vec[][] = [];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    faces.push([bottom[i]!, bottom[j]!, top[j]!], [bottom[i]!, top[j]!, top[i]!]);
    faces.push([top[i]!, top[j]!, peak]);
  }
  return piece(faces, ROCK, 0.1);
}

type Spike = { at: Vec; tilt: number; heading: number; radius: number; length: number };

function crystal({ at, tilt, heading, radius, length }: Spike, turn: number) {
  const axis: Vec = [
    Math.sin(tilt) * Math.cos(heading),
    Math.cos(tilt),
    Math.sin(tilt) * Math.sin(heading),
  ];
  const u = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]));
  const v = cross(axis, u);
  const ring = (center: Vec, size: number) =>
    Array.from({ length: 6 }, (_, i) => {
      const angle = turn + (i / 6) * 2 * Math.PI;
      return add(center, add(scale(u, Math.cos(angle) * size), scale(v, Math.sin(angle) * size)));
    });
  const base = ring(add(at, scale(axis, -0.3)), radius);
  const shoulder = ring(add(at, scale(axis, length * 0.76)), radius * 0.94);
  const tip = add(at, scale(axis, length));
  const faces: Vec[][] = [];
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    faces.push([base[i]!, base[j]!, shoulder[j]!, shoulder[i]!], [shoulder[i]!, shoulder[j]!, tip]);
  }
  return piece(faces, CRYSTAL, 0.55);
}

/** The first batch matches the cluster in the hub's own screenshots. Later ones vary. */
function spikes(seed: number, next: () => number): Spike[] {
  if (seed === 1) {
    return [
      { at: [0.05, 0.36, -0.12], tilt: 0.08, heading: 0, radius: 0.3, length: 2.05 },
      { at: [-0.4, 0.34, 0.05], tilt: 0.5, heading: Math.PI, radius: 0.19, length: 1.2 },
      { at: [0.42, 0.34, -0.08], tilt: 0.3, heading: -0.2, radius: 0.17, length: 1.15 },
      { at: [0.18, 0.38, 0.3], tilt: 0.42, heading: 0.9, radius: 0.15, length: 0.85 },
    ];
  }
  const count = 3 + Math.floor(next() * 3);
  return Array.from({ length: count }, (_, i) => {
    const heading = (i / count) * 2 * Math.PI + next();
    const reach = i === 0 ? 0 : 0.3 + next() * 0.2;
    return {
      at: [Math.cos(heading) * reach, 0.36, Math.sin(heading) * reach * 0.8],
      tilt: i === 0 ? next() * 0.15 : 0.25 + next() * 0.35,
      heading,
      radius: i === 0 ? 0.27 + next() * 0.06 : 0.13 + next() * 0.07,
      length: i === 0 ? 1.7 + next() * 0.5 : 0.7 + next() * 0.6,
    };
  });
}

export function crystalCluster(seed: number) {
  const next = random(seed * 7919);
  const faces = [...rock(next), ...spikes(seed, next).flatMap((spike) => crystal(spike, next()))];
  for (const [id, face] of faces.entries()) face.id = id;
  const triangles = faces.reduce((sum, face) => sum + face.points.length - 2, 0);
  return { faces, triangles };
}

export type Camera = { yaw: number; pitch: number; zoom: number };

/** The hub's preview camera, at (3, 2, 5) and looking at the model. */
export const homeCamera: Camera = {
  yaw: Math.atan2(3, 5),
  pitch: Math.asin(2 / Math.hypot(3, 2, 5)),
  zoom: 1,
};

// The key and rim lights of the hub's preview.
const KEY = unit([-3, 5, 4]);
const RIM = unit([3, 3, -4]);
const CENTER = 1.05;

/** Projects a point orthographically, as the hub's camera does. */
function viewer({ yaw, pitch, zoom }: Camera) {
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  const eye: Vec = [sy * cp, sp, cy * cp];
  const project = ([x, y, z]: Vec) => {
    const depth = x * sy + z * cy;
    return {
      x: (x * cy - z * sy) * zoom,
      y: -(y * cp - depth * sp - CENTER * cp) * zoom,
    };
  };
  return { eye, project };
}

const shade = (face: Face, eye: Vec) => {
  const light = 0.42 + 0.5 * Math.max(0, dot(face.normal, KEY));
  const rim = 0.28 * Math.max(0, dot(face.normal, RIM));
  const half = unit(add(KEY, eye));
  const glint = face.gloss * Math.max(0, dot(face.normal, half)) ** 24;
  const channel = (value: number, tint: number) =>
    Math.round(Math.min(255, value * light + tint * rim + 255 * glint));
  const [r, g, b] = face.color;
  return `rgb(${channel(r, 186)} ${channel(g, 216)} ${channel(b, 255)})`;
};

const path = (points: readonly { x: number; y: number }[]) =>
  "M" + points.map(({ x, y }) => `${x.toFixed(3)} ${y.toFixed(3)}`).join("L") + "Z";

/** The visible faces from back to front, the floor grid and the shadow, in SVG path data. */
export function drawCrystal(faces: readonly Face[], camera: Camera) {
  const { eye, project } = viewer(camera);
  const polygons = faces
    .filter((face) => dot(face.normal, eye) > 0)
    .map((face) => ({ face, depth: dot(mean(face.points), eye) }))
    .toSorted((a, b) => a.depth - b.depth)
    .map(({ face }) => ({
      id: face.id,
      d: path(face.points.map(project)),
      fill: shade(face, eye),
    }));

  // The hub's grid: 10 units wide in 40 cells, hidden from below.
  const lines: string[] = [];
  if (camera.pitch > 0) {
    for (let i = -20; i <= 20; i++) {
      const at = i / 4;
      lines.push(path([project([at, 0, -5]), project([at, 0, 5])]).slice(0, -1));
      lines.push(path([project([-5, 0, at]), project([5, 0, at])]).slice(0, -1));
    }
  }
  const shadow = path(
    Array.from({ length: 24 }, (_, i) => {
      const angle = (i / 24) * 2 * Math.PI;
      return project([Math.cos(angle) * 1.45 + 0.35, 0, Math.sin(angle) * 1.2 - 0.3]);
    }),
  );
  return { polygons, grid: lines.join(""), shadow };
}
