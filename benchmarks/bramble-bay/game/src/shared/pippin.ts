import { config } from "./config";
import { model, shape } from "./shapes";

const cream = "FFEFD1";
const cocoa = "492539";
const ember = "F3652F";
const chestnut = "913736";

export function makePippin(bay: Model) {
  const raft = model(bay, "Raft");
  const base = shape(raft, "Pad", "disk", "357F69", [12.4, 0.62, 12.4], [0, 0.04, -9]);
  raft.PrimaryPart = base;
  shape(raft, "Moss", "disk", "9DD554", [12.2, 0.22, 12.2], [0, 0.43, -9]);
  for (let i = 0; i < 10; i++) {
    const a = i * 36;
    const x = math.sin(math.rad(a)) * 4.65;
    const z = math.cos(math.rad(a)) * 4.65;
    shape(
      raft,
      "Leaf",
      "oval",
      i % 2 === 0 ? "A5D84F" : "75C75F",
      [3.7, 0.74, 4],
      [x, 0.5, z - 9],
      [-8, a, 0],
    );
  }
  for (const side of [-1, 1]) {
    shape(raft, "Lotus", "oval", "FF87AB", [1.32, 0.85, 1.18], [side * 4.2, 1.03, -6.4]);
    shape(raft, "Pollen", "oval", "FFDA57", [0.61, 0.56, 0.61], [side * 4.2, 1.4, -6.4]);
  }

  const pet = model(bay, "Pippin");
  const tail = [
    [2, 2.2, -10.6],
    [3.2, 2.4, -10.5],
    [4.3, 2.95, -10.4],
    [5.15, 3.74, -10.3],
    [5.8, 4.7, -10.2],
    [6.1, 5.85, -10.1],
    [6, 6.95, -10],
    [5.55, 7.92, -9.95],
  ] as const;
  let band = 0;
  for (const at of tail) {
    shape(
      pet,
      "Ring",
      "oval",
      band === 7 ? cream : band % 2 === 0 ? chestnut : ember,
      [2.4, 2.4, 2.4],
      at,
    );
    band++;
  }
  shape(pet, "Body", "oval", chestnut, [6.2, 5.7, 5.1], [0, 3.6, -9.7]);
  shape(pet, "Belly", "oval", "FFD59A", [4, 4.2, 2], [0, 3.13, -7.98]);
  shape(pet, "Scarf", "oval", "13A89A", [6.6, 1.78, 5.4], [0, 4.52, -9.27]);
  shape(pet, "ScarfEnd", "oval", "0ABAA7", [1.32, 2.9, 0.84], [-1.12, 3.54, -6.77], [0, 0, -30]);
  shape(pet, "Bell", "oval", "FFBC32", [1.11, 1.18, 0.8], [0, 3.93, -6.48]);
  shape(pet, "BellShine", "oval", "FFF1A3", [0.29, 0.29, 0.19], [-0.16, 4.12, -6.13]);
  shape(pet, "Head", "oval", ember, [8.6, 6.28, 6.1], [0, 7.25, -9.46]);

  for (const d of [-1, 1]) {
    shape(pet, "Foot", "oval", cocoa, [2.15, 1.93, 2.8], [1.96 * d, 1.64, -7.71], [-9, 8 * d, 0]);
    shape(pet, "Paw", "oval", cocoa, [1.94, 2.35, 2.06], [2.84 * d, 3.66, -7.69], [8, 0, 25 * d]);
    shape(
      pet,
      "Ear",
      "oval",
      cream,
      [2.76, 3.47, 1.84],
      [3.05 * d, 9.16, -9.47],
      [-9, 13 * d, -31 * d],
    );
    shape(
      pet,
      "InnerEar",
      "oval",
      cocoa,
      [2.1, 2.76, 1.35],
      [3.12 * d, 9.2, -9.06],
      [-9, 13 * d, -31 * d],
    );
    shape(
      pet,
      "Fuzz",
      "oval",
      "FF9375",
      [1.49, 1.77, 0.96],
      [3.1 * d, 9.12, -8.67],
      [-9, 13 * d, -31 * d],
    );
    shape(pet, "Ruff", "oval", cream, [3.49, 2.37, 2.51], [2.48 * d, 6.32, -8.2], [0, 0, 20 * d]);
    shape(
      pet,
      "Mask",
      "oval",
      "BD4329",
      [2.08, 2.34, 1.27],
      [1.89 * d, 7.1, -6.99],
      [0, 16 * d, 26 * d],
    );
    shape(
      pet,
      "Cheek",
      "oval",
      "FF9492",
      [1.08, 0.53, 0.48],
      [2.7 * d, 6.26, -6.99],
      [0, 17 * d, 7 * d],
    );
    shape(
      pet,
      "Brow",
      "oval",
      cream,
      [1.35, 0.66, 0.78],
      [1.86 * d, 8.53, -7.1],
      [0, 20 * d, -14 * d],
    );
    shape(pet, "Eye", "oval", "321F35", [1.12, 1.38, 0.88], [1.85 * d, 7.19, -6.47]);
    shape(pet, "Glint", "oval", "FFFFFF", [0.37, 0.38, 0.25], [1.85 * d - 0.14, 7.46, -6.07]);
    shape(pet, "Spark", "oval", "FFDCA5", [0.16, 0.16, 0.14], [1.85 * d + 0.2, 6.97, -6.07]);
    shape(pet, "Muzzle", "oval", cream, [2.34, 1.72, 1.18], [0.73 * d, 6.31, -6.49]);
  }
  shape(pet, "Nose", "oval", cocoa, [1, 0.68, 0.69], [0, 6.87, -5.97]);
  shape(pet, "SnoutShine", "oval", "AB6A5D", [0.34, 0.14, 0.14], [-0.11, 7, -5.65]);
  const mouth = shape(
    pet,
    "Mouth",
    "oval",
    cocoa,
    [1.71, 1.23, 0.63],
    [0, config.mouthY, config.mouthZ],
  );
  pet.PrimaryPart = mouth;
  shape(pet, "Tongue", "oval", "FF6878", [1.16, 0.53, 0.34], [0, 5.57, -5.54]);
  shape(pet, "SproutStem", "oval", "468654", [0.26, 1.2, 0.26], [-0.08, 10.49, -9.2], [0, 0, 11]);
  shape(pet, "Sprout", "oval", "88D538", [2.15, 0.97, 1.17], [-0.88, 11.09, -9.2], [0, 0, -23]);
  shape(pet, "Sprout", "oval", "5EC975", [1.8, 0.81, 1], [0.71, 10.98, -9.22], [0, 0, 30]);
}
