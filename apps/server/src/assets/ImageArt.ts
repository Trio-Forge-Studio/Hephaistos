import { createHash } from "node:crypto";

import type { Input } from "./Generate.ts";
import type { Raster } from "./ImagePng.ts";

type Color = readonly [number, number, number];
type Point = readonly [number, number];
type Random = () => number;

const ink: Color = [7, 11, 24];
const ivory: Color = [255, 247, 220];
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const mix = (a: Color, b: Color, t: number): Color => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];
const hex = (code: string): Color => [
  Number.parseInt(code.slice(0, 2), 16),
  Number.parseInt(code.slice(2, 4), 16),
  Number.parseInt(code.slice(4, 6), 16),
];

const palettes = {
  aurora: ["171741", "408d96", "9af2c9"],
  ice: ["14204a", "388aca", "d2fcff"],
  sunset: ["2f1844", "c44859", "ffd484"],
  jungle: ["112536", "288267", "d9f296"],
  ocean: ["131b48", "197fbd", "90eeee"],
  neon: ["181339", "933cb1", "ffb4ec"],
  ember: ["341622", "c33e39", "ffcc73"],
} as const;
const colorNames = [
  [/\bred\b/i, "ed5755"],
  [/\borange\b/i, "ff9848"],
  [/\b(?:gold|yellow)\b/i, "ecc64a"],
  [/\bgreen\b/i, "64c376"],
  [/\b(?:teal|turquoise|cyan)\b/i, "44cecd"],
  [/\bblue\b/i, "548bff"],
  [/\b(?:purple|violet|lavender)\b/i, "a47bea"],
  [/\bpink\b/i, "ef8ea9"],
  [/\bwhite\b/i, "f3e8db"],
  [/\bblack\b/i, "242434"],
] as const;

function randomSource(seed: number): Random {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

class Canvas {
  readonly pixels: Uint8Array;
  readonly aspect: number;
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.aspect = width / height;
    this.pixels = new Uint8Array(width * height * 4);
  }

  private blend(x: number, y: number, color: Color, opacity: number) {
    const index = (y * this.width + x) * 4;
    const alpha = clamp(opacity);
    this.pixels[index] = Math.round(lerp(this.pixels[index]!, color[0], alpha));
    this.pixels[index + 1] = Math.round(lerp(this.pixels[index + 1]!, color[1], alpha));
    this.pixels[index + 2] = Math.round(lerp(this.pixels[index + 2]!, color[2], alpha));
  }

  wash(top: Color, bottom: Color, light: Color, cx: number, cy: number) {
    const { width, height, pixels } = this;
    for (let y = 0; y < height; y++) {
      const base = mix(top, bottom, (y / height) ** 1.2);
      const dy = (y / height - cy) * 1.5;
      for (let x = 0; x < width; x++) {
        const index = (y * width + x) * 4;
        const dx = x / height - cx;
        const glow = 0.58 * Math.exp(-4.5 * (dx * dx + dy * dy));
        const vignette = 1 - 0.32 * ((x / width - 0.5) ** 2 + (y / height - 0.5) ** 2);
        const dither = ((x & 1) * 2 + (y & 1) * 3) / 5 - 0.5;
        pixels[index] = Math.round(lerp(base[0], light[0], glow) * vignette + dither);
        pixels[index + 1] = Math.round(lerp(base[1], light[1], glow) * vignette + dither);
        pixels[index + 2] = Math.round(lerp(base[2], light[2], glow) * vignette + dither);
        pixels[index + 3] = 255;
      }
    }
  }

  polygon(points: readonly Point[], color: Color, opacity = 1) {
    const scale = this.height;
    const first = Math.max(0, Math.floor(Math.min(...points.map(([, y]) => y)) * scale));
    const last = Math.min(this.height, Math.ceil(Math.max(...points.map(([, y]) => y)) * scale));
    for (let y = first; y < last; y++) {
      const row = (y + 0.5) / scale;
      const intersections: number[] = [];
      for (let index = 0; index < points.length; index++) {
        const [ax, ay] = points[index]!;
        const [bx, by] = points[(index + 1) % points.length]!;
        if (ay > row !== by > row) intersections.push(lerp(ax, bx, (row - ay) / (by - ay)) * scale);
      }
      intersections.sort((a, b) => a - b);
      for (let edge = 0; edge + 1 < intersections.length; edge += 2) {
        const left = Math.max(0, intersections[edge]!);
        const right = Math.min(this.width, intersections[edge + 1]!);
        for (let x = Math.floor(left); x < right; x++) {
          this.blend(x, y, color, opacity * (Math.min(x + 1, right) - Math.max(x, left)));
        }
      }
    }
  }

  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    color: Color,
    opacity = 1,
    stroke = 0,
    feather = 0,
  ) {
    const scale = this.height;
    const edge = Math.max(1 / scale, feather) / Math.min(rx, ry);
    const margin = 1 + edge / 2;
    const inner = 1 - stroke / Math.min(rx, ry);
    for (
      let row = Math.max(0, Math.floor((y - ry * margin) * scale));
      row < Math.min(this.height, (y + ry * margin) * scale);
      row++
    ) {
      const dy = ((row + 0.5) / scale - y) / ry;
      for (
        let col = Math.max(0, Math.floor((x - rx * margin) * scale));
        col < Math.min(this.width, (x + rx * margin) * scale);
        col++
      ) {
        const dx = ((col + 0.5) / scale - x) / rx;
        const distance = Math.sqrt(dx * dx + dy * dy);
        const coverage = clamp(0.5 + (1 - distance) / edge);
        const interior = stroke ? clamp(0.5 + (distance - inner) / edge) : 1;
        if (coverage > 0) this.blend(col, row, color, opacity * coverage * interior);
      }
    }
  }

  line(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    thickness: number,
    color: Color,
    opacity = 1,
  ) {
    const length = Math.hypot(bx - ax, by - ay);
    const dx = ((by - ay) * thickness) / (2 * length);
    const dy = ((ax - bx) * thickness) / (2 * length);
    this.polygon(
      [
        [ax + dx, ay + dy],
        [bx + dx, by + dy],
        [bx - dx, by - dy],
        [ax - dx, ay - dy],
      ],
      color,
      opacity,
    );
  }
}

function referenceStyle({ width, height, pixels }: Raster) {
  const dark = [0, 0, 0];
  const light = [0, 0, 0];
  let darkWeight = 0;
  let lightWeight = 0;
  let focus = 0;
  for (let row = 0; row < 32; row++) {
    for (let col = 0; col < 32; col++) {
      const offset =
        (Math.floor(((row + 0.5) * height) / 32) * width + Math.floor(((col + 0.5) * width) / 32)) *
        4;
      const color = [pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!];
      const brightness = (color[0]! * 0.2126 + color[1]! * 0.7152 + color[2]! * 0.0722) / 255;
      const alpha = pixels[offset + 3]! / 255;
      const shade = alpha * (1 - brightness) ** 3;
      const shine = alpha * brightness ** 4;
      darkWeight += shade;
      lightWeight += shine;
      focus += ((col + 0.5) / 32) * shine;
      for (let channel = 0; channel < 3; channel++) {
        dark[channel] = dark[channel]! + color[channel]! * shade;
        light[channel] = light[channel]! + color[channel]! * shine;
      }
    }
  }
  if (darkWeight + lightWeight === 0) return undefined;
  const colorAt = (totals: number[], weight: number): Color =>
    weight > 0 ? [totals[0]! / weight, totals[1]! / weight, totals[2]! / weight] : ink;
  return {
    dark: colorAt(dark, darkWeight),
    light: colorAt(light, lightWeight),
    focus: lightWeight > 0 ? focus / lightWeight : 0.5,
  };
}

function glint(
  canvas: Canvas,
  x: number,
  y: number,
  radius: number,
  color: Color,
  opacity: number,
) {
  canvas.polygon(
    [
      [x, y - radius],
      [x + radius * 0.17, y - radius * 0.18],
      [x + radius * 0.68, y],
      [x + radius * 0.17, y + radius * 0.18],
      [x, y + radius],
      [x - radius * 0.17, y + radius * 0.18],
      [x - radius * 0.68, y],
      [x - radius * 0.17, y - radius * 0.18],
    ],
    color,
    opacity,
  );
}

function stars(canvas: Canvas, random: Random, color: Color, count: number, bottom: number) {
  for (let index = 0; index < count; index++) {
    const x = random() * canvas.aspect;
    const y = lerp(0.04, bottom, random());
    const size = lerp(0.001, 0.004, random() ** 3);
    canvas.ellipse(x, y, size, size, color, lerp(0.22, 0.81, random()));
    if (index % 13 === 2) glint(canvas, x, y, size * 4, color, 0.88);
  }
}

function landscape(
  canvas: Canvas,
  random: Random,
  dark: Color,
  mid: Color,
  light: Color,
  focus: number,
  mode: "canyon" | "lake" | "ocean",
  snowy: boolean,
) {
  const edge = canvas.aspect;
  const horizon = lerp(0.58, 0.66, random());
  canvas.wash(dark, mix(mid, light, 0.42), light, focus, 0.36);
  stars(canvas, random, ivory, 36, 0.48);
  const radius = lerp(0.071, 0.107, random());
  const sunY = lerp(0.22, 0.37, random());
  canvas.ellipse(focus, sunY, radius * 1.7, radius * 1.7, light, 0.16, 0, radius);
  canvas.ellipse(focus, sunY, radius * 1.2, radius * 1.2, light, 0.33, 0, radius * 0.35);
  canvas.ellipse(focus, sunY, radius, radius, mix(light, ivory, 0.55));
  for (let layer = 0; layer < 4; layer++) {
    const baseline = horizon - (3 - layer) * 0.025;
    const shade = mix(mid, dark, 0.14 + layer * 0.19);
    const peaks: Point[] = [];
    for (let index = -1; index < 9; index++) {
      const x = ((index + random() * 0.47) * edge) / 7;
      const height = lerp(0.035, mode === "ocean" ? 0.1 : 0.29, random()) * (1 - layer * 0.13);
      if (mode === "canyon") {
        peaks.push(
          [x - 0.02, baseline - height * 0.77],
          [x, baseline - height],
          [x + 0.058, baseline - height],
          [x + 0.08, baseline - height * 0.44],
        );
      } else {
        peaks.push(
          [x - edge * 0.035, baseline - height * 0.35],
          [x, baseline - height],
          [x + edge * 0.046, baseline - height * 0.55],
        );
      }
      peaks.push([x + edge * 0.071, baseline - height * 0.29]);
    }
    canvas.polygon([...peaks, [edge * 1.4, horizon + 0.023], [-edge, horizon + 0.023]], shade);
    for (let index = 1; index < peaks.length - 1; index += mode === "canyon" ? 5 : 4) {
      const [x, y] = peaks[index]!;
      const ridge = peaks[index + 1]!;
      canvas.polygon(
        [[x, y], ridge, [ridge[0] + edge * 0.02, baseline], [x + edge * 0.02, baseline]],
        mix(shade, ink, 0.3),
        0.65,
      );
      if (snowy) {
        const span = (baseline - y) * 0.32;
        canvas.polygon(
          [
            [x, y],
            [x + span * 0.55, y + span],
            [x + span * 0.13, y + span * 0.61],
            [x - span * 0.36, y + span * 0.89],
          ],
          mix(light, ivory, 0.45),
          0.45,
        );
      }
    }
  }
  for (let step = 0; step < 48; step++) {
    const t = step / 48;
    const y = lerp(horizon, 1, t);
    const bottom = lerp(horizon, 1, (step + 1) / 48) + 1 / canvas.height;
    canvas.polygon(
      [
        [0, y],
        [edge, y],
        [edge, bottom],
        [0, bottom],
      ],
      mix(mid, dark, 0.31 + t * 0.66),
    );
  }
  if (mode === "canyon") {
    const path = [
      [focus - 0.02, horizon],
      [focus + 0.05, horizon],
      [focus - 0.05, 0.77],
      [focus + 0.26, 1],
      [focus - 0.44, 1],
      [focus - 0.13, 0.77],
    ] as const;
    canvas.polygon(path, mix(mid, light, 0.48), 0.69);
    canvas.line(focus - 0.13, 0.77, focus - 0.44, 1, 0.012, light, 0.48);
  }
  for (let index = 0; index < 112; index++) {
    const depth = random() ** 1.5;
    const y = lerp(horizon + 0.006, 1, depth);
    const x = index < 73 ? focus + (random() - 0.5) * (0.18 + depth * 1.1) : random() * edge;
    const length = lerp(0.012, 0.21, depth) * lerp(0.21, 1, random());
    const tint = index < 73 ? light : mix(mid, light, 0.33);
    canvas.ellipse(x, y, length, 0.002 + depth * 0.001, tint, lerp(0.11, 0.42, random()));
  }
  if (mode !== "ocean") {
    for (const side of [-1, 1]) {
      const x = side === -1 ? 0 : edge;
      canvas.polygon(
        [
          [x, 0.79],
          [x + side * -0.13 * edge, 0.84],
          [x + side * -0.31 * edge, 1],
          [x, 1],
        ],
        mix(dark, ink, 0.36),
      );
      for (let i = 0; i < 10; i++) {
        const offset = i / 10;
        const tx = x - side * edge * (0.022 + offset * 0.145);
        const root = 0.84 + offset * 0.14 + random() * 0.025;
        const h = lerp(0.08, 0.22, random()) * (1 - offset * 0.4);
        const tree = mix(dark, ink, 0.53 + random() * 0.42);
        if (mode === "canyon") {
          canvas.polygon(
            [
              [tx - h * 0.21, root],
              [tx - h * 0.11, root - h * 0.46],
              [tx + h * 0.05, root - h * 0.72],
              [tx + h * 0.17, root - h * 0.59],
              [tx + h * 0.19, root],
            ],
            tree,
          );
        } else {
          for (let tier = 0; tier < 4; tier++) {
            const top = root - h + tier * h * 0.2;
            const spread = h * (0.11 + tier * 0.023);
            canvas.polygon(
              [
                [tx, top],
                [tx + spread, top + h * 0.42],
                [tx - spread, top + h * 0.42],
              ],
              tree,
            );
          }
        }
      }
    }
  }
}

function orbit(
  canvas: Canvas,
  random: Random,
  dark: Color,
  mid: Color,
  light: Color,
  focus: number,
) {
  const y = lerp(0.37, 0.48, random());
  const radius = lerp(0.22, 0.29, random());
  canvas.wash(mix(dark, ink, 0.4), dark, mid, focus, y);
  stars(canvas, random, mix(light, ivory, 0.42), 220, 0.97);
  const angle = lerp(-0.49, -0.24, random());
  const drawRings = (start: number) => {
    for (let ring = 0; ring < 6; ring++) {
      const size = radius * (1.45 + ring * 0.09);
      let prior: Point | undefined;
      for (let step = 0; step <= 64; step++) {
        const theta = start + (step * Math.PI) / 64;
        const x = Math.cos(theta) * size;
        const ry = Math.sin(theta) * size * 0.31;
        const point: Point = [
          focus + x * Math.cos(angle) - ry * Math.sin(angle),
          y + x * Math.sin(angle) + ry * Math.cos(angle),
        ];
        if (prior)
          canvas.line(...prior, ...point, 0.002 + (ring % 3) * 0.0014, light, 0.25 + 0.08 * ring);
        prior = point;
      }
    }
  };
  drawRings(Math.PI);
  canvas.ellipse(focus, y, radius * 1.15, radius * 1.15, light, 0.2, 0, 0.1);
  canvas.ellipse(focus, y, radius, radius, mix(dark, ink, 0.24));
  canvas.ellipse(
    focus - radius * 0.17,
    y - radius * 0.18,
    radius * 0.77,
    radius * 0.75,
    mid,
    0.68,
    0,
    radius * 0.24,
  );
  canvas.ellipse(
    focus - radius * 0.31,
    y - radius * 0.31,
    radius * 0.67,
    radius * 0.47,
    light,
    0.27,
    0,
    radius * 0.32,
  );
  canvas.ellipse(focus, y, radius, radius, light, 0.44, 0.003);
  drawRings(0);
  const moonX = focus < canvas.aspect * 0.5 ? canvas.aspect * 0.79 : canvas.aspect * 0.23;
  canvas.ellipse(moonX, 0.26, 0.039, 0.039, mix(light, ivory, 0.25));
  canvas.ellipse(moonX + 0.019, 0.255, 0.031, 0.036, mix(dark, ink, 0.3), 0.85, 0, 0.006);
}

const symbols = {
  bolt: [
    [0.1, -1],
    [-0.62, 0.15],
    [-0.08, 0.15],
    [-0.25, 1],
    [0.66, -0.25],
    [0.08, -0.25],
  ],
  flame: [
    [0.02, -1],
    [0.49, -0.57],
    [0.71, -0.13],
    [0.66, 0.43],
    [0.37, 0.79],
    [0, 0.9],
    [-0.37, 0.79],
    [-0.65, 0.48],
    [-0.71, 0.03],
    [-0.45, -0.42],
    [-0.18, -0.09],
    [-0.16, -0.58],
  ],
  leaf: [
    [0.68, -0.81],
    [0.72, -0.22],
    [0.58, 0.26],
    [0.23, 0.61],
    [-0.34, 0.67],
    [-0.62, 0.4],
    [-0.67, 0.01],
    [-0.43, -0.39],
    [0.03, -0.63],
  ],
  gem: [
    [-0.6, -0.66],
    [0.6, -0.66],
    [0.94, -0.16],
    [0, 0.91],
    [-0.94, -0.16],
  ],
} satisfies Record<string, readonly Point[]>;

function emblem(
  canvas: Canvas,
  random: Random,
  dark: Color,
  mid: Color,
  light: Color,
  focus: number,
  motif: keyof typeof symbols | "star",
  wide: boolean,
) {
  const cy = 0.49;
  canvas.wash(mix(dark, ink, 0.33), dark, mid, focus, cy);
  stars(canvas, random, light, wide ? 105 : 49, 0.96);
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * 2 * Math.PI;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const end = lerp(0.38, 0.55, random());
    canvas.line(
      focus + dx * 0.32,
      cy + dy * 0.32,
      focus + dx * end,
      cy + dy * end,
      0.0028,
      light,
      0.31,
    );
    glint(canvas, focus + dx * end, cy + dy * end, i % 3 === 0 ? 0.021 : 0.009, light, 0.75);
  }
  canvas.ellipse(focus, cy, 0.344, 0.344, light, 0.25, 0, 0.13);
  canvas.ellipse(focus, cy, 0.389, 0.389, light, 0.36, 0.004);
  canvas.ellipse(focus, cy + 0.021, 0.317, 0.317, ink, 0.75);
  canvas.ellipse(focus, cy, 0.318, 0.318, mix(mid, light, 0.51));
  canvas.ellipse(focus, cy + 0.008, 0.304, 0.304, mix(dark, mid, 0.55));
  canvas.ellipse(focus, cy, 0.272, 0.272, light, 0.43, 0.003);
  canvas.ellipse(focus - 0.065, cy - 0.061, 0.205, 0.185, mid, 0.66, 0, 0.13);
  const outline: readonly Point[] =
    motif === "star"
      ? Array.from({ length: 10 }, (_, i): Point => {
          const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
          const radius = i % 2 === 0 ? 1 : 0.47;
          return [Math.cos(angle) * radius, Math.sin(angle) * radius];
        })
      : symbols[motif];
  const zoom = lerp(0.175, 0.207, random());
  const polygon = outline.map(([x, y]): Point => [focus + x * zoom, cy + y * zoom]);
  canvas.polygon(
    polygon.map(([x, y]): Point => [x + 0.012, y + 0.024]),
    ink,
    0.8,
  );
  canvas.polygon(polygon, mix(light, ivory, 0.28));
  const pivot: Point = [focus - 0.015, cy - 0.028];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const tint = a[1] + b[1] < cy * 2 ? ivory : mid;
    canvas.polygon([a, b, pivot], tint, lerp(0.14, 0.56, random()));
    canvas.line(...a, ...b, 0.005, mix(light, ivory, 0.59), 0.75);
  }
  glint(canvas, focus - zoom * 0.74, cy - zoom * 0.54, 0.037, ivory, 0.94);
}

export function drawImage(input: Input, reference: Raster | undefined): Raster {
  const { kind, prompt, seed } = input;
  const random = randomSource(
    createHash("sha256").update(String(seed)).update("\0").update(prompt).digest().readUInt32LE(0),
  );
  const canvas =
    kind === "thumbnail"
      ? new Canvas(1280, 720)
      : kind === "icon"
        ? new Canvas(512, 512)
        : new Canvas(1024, 1024);
  const space = /\b(space|planet|orbit|galaxy|cosmic|nebula|saturn)\b/i.test(prompt);
  const canyon = /\b(canyon|desert|mesa|dunes|western|volcano|lava)\b/i.test(prompt);
  const ocean = /\b(ocean|sea|beach|coast|waves|island|tropical|water)\b/i.test(prompt);
  const snowy = /\b(snow|snowy|winter|frozen|ice|arctic|glacier)\b/i.test(prompt);
  const colors = snowy
    ? palettes.ice
    : canyon
      ? palettes.ember
      : ocean
        ? palettes.ocean
        : space || /\b(neon|cyber|magic)\b/i.test(prompt)
          ? palettes.neon
          : /\b(sunset|sunrise|dawn|dusk|autumn)\b/i.test(prompt)
            ? palettes.sunset
            : /\b(jungle|forest|woods|garden)\b/i.test(prompt)
              ? palettes.jungle
              : (Object.values(palettes)[Math.floor(random() * Object.keys(palettes).length)] ??
                palettes.aurora);
  let dark = hex(colors[0]);
  let mid = hex(colors[1]);
  let light = hex(colors[2]);
  const explicit = Array.from(prompt.matchAll(/#([\da-f]{6})\b/gi), ([, value]) => hex(value!));
  for (const [pattern, color] of colorNames) {
    if (pattern.test(prompt)) explicit.push(hex(color));
  }
  const preferred = explicit[0];
  if (preferred) {
    dark = mix(dark, preferred, 0.21);
    mid = mix(mid, preferred, 0.73);
    light = mix(explicit[1] ?? preferred, ivory, 0.38);
  }
  const style = reference && referenceStyle(reference);
  const center = kind === "icon" ? 0.5 : lerp(0.31, 0.69, random());
  let focus = center * canvas.aspect;
  if (style) {
    dark = mix(dark, mix(style.dark, ink, 0.35), 0.55);
    mid = mix(mid, mix(style.dark, style.light, 0.48), 0.42);
    light = mix(light, mix(style.light, ivory, 0.21), 0.58);
    focus = lerp(focus, lerp(0.23, 0.77, style.focus) * canvas.aspect, kind === "icon" ? 0.2 : 0.7);
  }
  const motif = /\b(lightning|bolt|electric|thunder|energy)\b/i.test(prompt)
    ? "bolt"
    : /\b(fire|flame|ember|lava)\b/i.test(prompt)
      ? "flame"
      : /\b(leaf|nature|plant|forest)\b/i.test(prompt)
        ? "leaf"
        : /\b(star|sun|magic|spark)\b/i.test(prompt)
          ? "star"
          : "gem";
  if (kind === "icon" || /\b(logo|badge|gem|crystal|emblem|abstract|portal)\b/i.test(prompt)) {
    emblem(canvas, random, dark, mid, light, focus, motif, canvas.aspect > 1);
  } else if (space) {
    orbit(canvas, random, dark, mid, light, focus);
  } else {
    landscape(
      canvas,
      random,
      dark,
      mid,
      light,
      focus,
      canyon ? "canyon" : ocean ? "ocean" : "lake",
      snowy,
    );
  }
  return canvas;
}
