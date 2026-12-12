import { Lighting, Workspace } from "@rbxts/services";
import { config } from "./config";
import { makePippin } from "./pippin";
import { model, shape } from "./shapes";
import { text } from "./text";

const sea = "48C2D3";
const foam = "A8F3DE";
const sand = "FFCD8A";
const bark = "85453D";
const grass = "9CD950";
const pine = "197A70";
const gold = "FFC632";

function island(parent: Model, x: number, z: number, radius: number, top: number, solid = false) {
  const d = 2 * radius;
  shape(parent, "Foam", "disk", foam, [d + 2.2, 0.1, d + 2.2], [x, 0, z]);
  shape(parent, "Shore", "disk", sand, [d, top + 1.6, d], [x, top / 2 - 1.16, z], undefined, solid);
  shape(parent, "Turf", "disk", grass, [d - 2, 0.63, d - 2], [x, top - 0.32, z], undefined, solid);
}

function tree(parent: Model, x: number, y: number, z: number, h: number, autumn = false) {
  const leaves = autumn ? ["EB6457", "FF9260", "FFC95F"] : [pine, "28AB76", "73CB50"];
  shape(parent, "Stem", "disk", bark, [h * 0.15, h * 0.64, h * 0.15], [x, y + h * 0.31, z]);
  for (let i = 0; i < 3; i++) {
    const w = h * (0.74 - 0.124 * i);
    shape(parent, "Crown", "oval", leaves[i], [w, h * 0.51, w], [x, y + h * (0.54 + 0.17 * i), z]);
  }
}

function flower(parent: Model, x: number, y: number, z: number, color: string) {
  for (let i = 0; i < 5; i++) {
    const angle = i * 72;
    const dx = math.sin(math.rad(angle)) * 0.45;
    const dz = math.cos(math.rad(angle)) * 0.45;
    shape(parent, "Petal", "oval", color, [0.65, 0.45, 0.93], [x + dx, y, z + dz], [-20, angle, 0]);
  }
  shape(parent, "Heart", "oval", gold, [0.8, 0.66, 0.8], [x, y + 0.16, z]);
}

function horizon(bay: Model) {
  const coast = model(bay, "ClementineCliffs");
  for (let i = -5; i <= 5; i++) {
    const x = i * 18;
    const height = 13 + 8 * math.sin(i * 1.7 + 4);
    const z = -64 + math.abs(i) * 4;
    shape(coast, "Bluff", "disk", "AB8DA0", [29, height + 2, 29], [x, height / 2 - 1, z]);
    shape(coast, "Canopy", "oval", "74BD76", [30, 7, 30], [x, height - 1, z]);
    tree(coast, x, height, z, 10 + (i % 3) * 2, i % 4 === 1);
    shape(coast, "Cloud", "oval", "FFFAED", [29, 6, 12], [x * 1.6, 33 + 8 * math.sin(i), z - 38]);
  }
  for (const [x, z, r, h] of [
    [-36, -19, 14, 4],
    [-51, 9, 20, 7],
    [58, -16, 16, 4],
    [59, 23, 12, 4],
    [-13, -38, 9, 2],
  ]) {
    island(coast, x, z, r, h);
    tree(coast, x - 3, h, z + 2, 12);
    tree(coast, x + 3, h, z - 2, 9, true);
    tree(coast, x + 6, h, z + 1, 5);
  }
  for (const x of [-35, 18]) {
    shape(coast, "Shelf", "disk", "AB8DA0", [13, 14.6, 13], [x, 6.6, -46]);
    shape(coast, "Pool", "disk", "6CDDE5", [13, 0.26, 13], [x, 13.9, -46]);
    shape(coast, "Falls", "plank", "6CDDE5", [6, 16, 3], [x, 6, -40]);
    shape(coast, "Falls", "plank", "9EEFF4", [1.1, 16, 3.2], [x - 1, 6, -40]);
    for (let i = -1; i <= 1; i++) {
      shape(coast, "Mist", "oval", "D6FAF1", [5, 3.1, 4], [x + i * 2.8, 0.9, -38]);
    }
  }
  const beacon = model(bay, "BerryLight");
  island(beacon, 29, -33, 10, 2.1);
  for (let i = 0; i < 5; i++) {
    const d = 7.5 - i * 0.55;
    shape(
      beacon,
      "Stripe",
      "disk",
      i % 2 === 0 ? "FFF1BF" : "F35457",
      [d, 3, d],
      [29, 3.5 + i * 3, -33],
    );
  }
  shape(beacon, "Balcony", "disk", "444065", [7.6, 0.8, 7.6], [29, 17.3, -33]);
  shape(beacon, "Lamp", "disk", "FFE96B", [4.1, 3.4, 4.1], [29, 19.2, -33]).Material =
    Enum.Material.Neon;
  shape(beacon, "Dome", "oval", "F35457", [7.3, 3.5, 7.3], [29, 21.3, -33]);
  shape(beacon, "Finial", "oval", gold, [1.65, 2.6, 1.65], [29, 23, -33]);
  tree(beacon, 23, 2.1, -30, 9);
  tree(beacon, 35, 2.1, -34, 7, true);
}

function welcome(bay: Model) {
  const sign = model(bay, "Welcome");
  for (const x of [-21.5, -14.5]) {
    shape(sign, "Pilings", "disk", bark, [0.85, 7.7, 0.85], [x, 2.6, -8.3]);
    shape(sign, "Float", "disk", "FF8564", [1.32, 0.8, 1.32], [x, 0.54, -8.3]);
    shape(sign, "Ripple", "disk", foam, [2.4, 0.08, 2.4], [x, 0.02, -8.3]);
  }
  shape(sign, "Trim", "plank", bark, [11.9, 3.2, 0.63], [-18, 5, -7.76], [0, 0, -4]);
  const face = shape(
    sign,
    "Welcome",
    "plank",
    "FFF1BE",
    [11.45, 2.75, 0.56],
    [-18, 5, -7.55],
    [0, 0, -4],
  );
  const surface = new Instance("SurfaceGui");
  surface.SizingMode = Enum.SurfaceGuiSizingMode.FixedSize;
  surface.CanvasSize = new Vector2(570, 136);
  surface.Face = Enum.NormalId.Back;
  surface.LightInfluence = 0;
  surface.Parent = face;
  const label = new Instance("TextLabel");
  label.Size = UDim2.fromScale(1, 1);
  label.BackgroundTransparency = 1;
  label.TextColor3 = Color3.fromHex("773745");
  label.TextSize = 83;
  label.Font = Enum.Font.FredokaOne;
  label.Text = text("title");
  label.Parent = surface;
  shape(sign, "Berry", "oval", "FF3164", [1.84, 1.88, 1.84], [-22.35, 7.05, -7.6]);
  shape(sign, "Leaf", "oval", "69D946", [1.6, 0.76, 0.93], [-21.79, 7.99, -7.6], [0, 0, 24]);
  flower(sign, -13.27, 3.1, -7.3, "FF7DB2");
}

function jetty(bay: Model) {
  const dock = model(bay, "BerryPier");
  island(dock, -6, 33, 22, 1.04, true);
  for (let i = 0; i < 11; i++) {
    const color = ["DE965D", "ECA967", "F1B878"][i % 3];
    shape(
      dock,
      "Board",
      "plank",
      color,
      [21 + (i % 2) * 0.36, 1.1, 1.91],
      [0, 0.6, 6 + 2 * i],
      undefined,
      true,
    );
    for (const d of [-1, 1]) {
      shape(dock, "Peg", "disk", "9A574A", [0.28, 0.1, 0.28], [d * 9.28, 1.14, 6 + i * 2]);
    }
  }
  for (const d of [-1, 1]) {
    for (const z of [6.9, 13, 23]) {
      shape(dock, "Post", "disk", bark, [1.36, 4.3, 1.36], [d * 10, 1.1, z]);
      shape(dock, "Rope", "disk", "FFD7A1", [1.47, 0.5, 1.47], [d * 10, 2.64, z]);
      shape(dock, "Cap", "disk", sand, [1.2, 0.08, 1.2], [d * 10, 3.26, z]);
    }
    const x = d * 8.44;
    for (let i = 0; i < 3; i++) {
      shape(
        dock,
        "Basket",
        "disk",
        i === 1 ? "A26147" : "F2B046",
        [2.4 + i * 0.19, 0.52, 2.4 + i * 0.19],
        [x, 1.41 + i * 0.5, 9],
      );
    }
    for (let i = -1; i <= 1; i++) {
      shape(
        dock,
        "Berry",
        "oval",
        i === 0 ? "FF3060" : "DB204E",
        [1.27, 1.27, 1.27],
        [x + 0.74 * i, i === 0 ? 3.38 : 2.94, 9.3 - i * 0.4],
      );
    }
    shape(dock, "Leaf", "oval", "80CE3E", [1.35, 0.52, 0.64], [x + 0.41, 4, 9.2], [0, 0, 34]);
  }
  const { x, z } = config.home;
  shape(bay, "Home", "disk", "FFD764", [10, 0.07, 10], [x, 1.17, z]);
  shape(dock, "Mat", "disk", "E67356", [9.5, 0.07, 9.5], [x, 1.2, z]);
  shape(dock, "Sun", "disk", "FFE7AC", [3, 0.07, 3], [x, 1.24, z]);
  for (let i = 0; i < 8; i++) {
    const a = i * 45;
    shape(
      dock,
      "Ray",
      "oval",
      "FFE7AC",
      [1.4, 0.08, 2.35],
      [x + 2.9 * math.sin(math.rad(a)), 1.245, z + 2.9 * math.cos(math.rad(a))],
      [0, a, 0],
    );
  }
  for (const [tx, tz, h] of [
    [-19, 22, 13],
    [-13, 16, 8],
    [-15, 25, 7],
    [10, 32, 11],
    [-8, 39, 14],
  ]) {
    tree(dock, tx, 1, tz, h, h === 8 || h === 11);
  }
  for (const x of [-14, -12, 11, 13]) flower(dock, x, 1.32, 27 + (x % 3), "FF81A7");
}

function eggRun(bay: Model) {
  const route = model(bay, "SunstoneTrail");
  for (const { x, z } of config.path) {
    shape(route, "Float", "disk", "92545B", [7.6, 2.2, 7.6], [x, -0.22, z], undefined, true);
    shape(route, "GoldRim", "disk", gold, [7.8, 0.39, 7.8], [x, 0.81, z], undefined, true);
    shape(route, "Stone", "disk", "F68F4B", [6.78, 0.31, 6.78], [x, 0.99, z], undefined, true);
    const arrow = model(route, "Arrow");
    for (const d of [-1, 1]) {
      shape(
        arrow,
        "Stripe",
        "plank",
        "FFF8CB",
        [0.87, 0.1, 3.1],
        [x + d * 0.78, 1.15, z + d * 0.78],
        [0, d === 1 ? 0 : 90, 0],
      );
    }
  }
  const nest = model(bay, "Nest");
  const { x, z } = config.nest;
  island(nest, x, z, 9, 1.24, true);
  tree(nest, x + 5.2, 1.2, z - 2, 10, true);
  tree(nest, x + 3.6, 1.2, z - 5, 7);
  for (const d of [-1, 1]) {
    flower(nest, x + d * 4.8, 1.58, z + 2, "FF81A7");
    flower(nest, x + d * 4, 1.58, z + 3.4, "FFF6EE");
  }
  shape(nest, "Straw", "disk", "D47D36", [7.3, 0.48, 7.3], [x, 1.44, z]);
  for (let i = 0; i < 12; i++) {
    const a = i * 30;
    const px = x + 3.18 * math.sin(math.rad(a));
    const pz = z + 3.18 * math.cos(math.rad(a));
    shape(
      nest,
      "Twig",
      "oval",
      i % 2 === 0 ? gold : sand,
      [3.7, 0.98, 1.71],
      [px, 1.92, pz],
      [0, a, 16],
    );
  }
  const egg = shape(nest, "Egg", "oval", "FFF3BC", [4.15, 5.7, 4.15], [x, 4.26, z]);
  for (let i = 0; i < 8; i++) {
    const a = i * 45;
    const dx = 1.97 * math.sin(math.rad(a));
    const dz = 1.97 * math.cos(math.rad(a));
    shape(
      egg,
      "Spot",
      "oval",
      i % 2 === 0 ? "11C9BB" : "FC9760",
      [1.32, 1.28, 0.35],
      [x + dx, 3.73 + (i % 2), z + dz],
      [0, a, -15],
    );
  }
}

export function buildBay() {
  const previous = Workspace.FindFirstChild("BrambleBay");
  if (previous?.IsA("Model")) return previous;
  const bay = new Instance("Model");
  bay.Name = "BrambleBay";
  bay.ModelStreamingMode = Enum.ModelStreamingMode.Persistent;
  shape(bay, "Sea", "plank", sea, [512, 2, 512], [0, -1, 0]).CastShadow = false;
  const lagoon = model(bay, "Lagoon");
  const rng = new Random(136);
  for (let i = 0; i < 80; i++) {
    const x = rng.NextNumber(-45, 48);
    const z = rng.NextNumber(-37, 26);
    const w = rng.NextNumber(0.6, 4.5);
    shape(
      lagoon,
      "Wave",
      "oval",
      i % 4 === 0 ? "D2FFF5" : "7EDFEB",
      [w, 0.08, 0.35],
      [x, 0.02, z],
    ).CastShadow = false;
  }
  for (const [x, z] of [
    [-11, -5],
    [-17, -4],
    [-23, 7],
    [15, -13],
    [14, 4],
    [19, 3],
  ]) {
    shape(lagoon, "Lily", "disk", "63BE67", [3.7, 0.24, 3.7], [x, 0.1, z]);
    if (x % 2 === 0) flower(lagoon, x, 0.46, z, "FCA4D4");
  }
  horizon(bay);
  welcome(bay);
  jetty(bay);
  eggRun(bay);
  makePippin(bay);
  bay.Parent = Workspace;
  return bay;
}

export function lightBay() {
  Lighting.ClockTime = 14.2;
  Lighting.Brightness = 1.85;
  Lighting.ExposureCompensation = -0.22;
  Lighting.Ambient = Color3.fromHex("736682");
  Lighting.OutdoorAmbient = Color3.fromHex("99ABC5");
  Lighting.EnvironmentDiffuseScale = 0.32;
  Lighting.GlobalShadows = true;
  Lighting.ShadowSoftness = 0.45;
  Lighting.FogColor = Color3.fromHex("BDE7F7");
  Lighting.FogStart = 46;
  Lighting.FogEnd = 170;
}
