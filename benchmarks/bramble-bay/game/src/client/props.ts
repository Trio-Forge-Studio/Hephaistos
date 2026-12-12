import { model, shape } from "shared/shapes";

export function berry(parent: Instance) {
  const prop = model(parent, "Berry");
  const fruit = shape(prop, "Fruit", "oval", "FF285D", [1.32, 1.4, 1.32], [0, 0, 0]);
  prop.PrimaryPart = fruit;
  shape(prop, "Leaf", "oval", "76D839", [0.98, 0.39, 0.64], [0.24, 0.73, 0], [0, 0, 26]);
  shape(prop, "Leaf", "oval", "33AA54", [0.67, 0.36, 0.58], [-0.27, 0.69, 0], [0, 0, -25]);
  shape(prop, "Shine", "oval", "FFEDAC", [0.27, 0.31, 0.17], [-0.2, 0.28, 0.56]);
  return { prop, fruit };
}

export function chick(parent: Instance) {
  const pet = model(parent, "Pip");
  pet.PrimaryPart = shape(pet, "Body", "oval", "FFDA55", [1.75, 1.7, 1.6], [0, 0, 0]);
  shape(pet, "Beak", "oval", "FF843B", [0.56, 0.28, 0.46], [0, -0.07, 0.8]);
  shape(pet, "Sprout", "oval", "87D92F", [0.84, 0.37, 0.45], [0.17, 0.92, 0], [0, 0, 20]);
  for (const d of [-1, 1]) {
    shape(pet, "Eye", "oval", "462940", [0.22, 0.31, 0.25], [d * 0.36, 0.16, 0.71]);
    shape(pet, "Wing", "oval", "FFEFA8", [0.87, 0.57, 0.65], [d * 0.99, -0.03, 0], [0, 0, d * 20]);
  }
  return pet;
}

export function prize(parent: Instance) {
  const egg = model(parent, "CarriedEgg");
  egg.PrimaryPart = shape(egg, "Shell", "oval", "FFF3BC", [2, 2.6, 2], [0, 0, 0]);
  for (let i = 0; i < 6; i++) {
    const a = i * 60;
    const dx = 0.95 * math.sin(math.rad(a));
    const dz = 0.95 * math.cos(math.rad(a));
    shape(
      egg,
      "Spot",
      "oval",
      i % 2 === 0 ? "11C9BB" : "FC9760",
      [0.58, 0.6, 0.25],
      [dx, i % 2 === 0 ? -0.23 : 0.29, dz],
      [0, a, 0],
    );
  }
  return egg;
}

export function crown(parent: Instance) {
  const gold = "FFD142";
  const pieces = [shape(parent, "Band", "disk", gold, [3.7, 0.78, 3.7], [0, 10.1, -9.43])];
  for (let i = 0; i < 6; i++) {
    const a = i * 60;
    const x = 1.46 * math.sin(math.rad(a));
    const z = 1.46 * math.cos(math.rad(a)) - 9.43;
    pieces.push(
      shape(parent, "Tiara", "plank", gold, [1.38, 1.38, 0.45], [x, 10.52, z], [0, a, 45]),
    );
    pieces.push(shape(parent, "Jewel", "oval", "FF4878", [0.5, 0.58, 0.51], [x, 11.39, z]));
  }
  return pieces;
}

export function sound(parent: Instance, file: string, volume: number) {
  const player = new Instance("AudioPlayer");
  player.Asset = "rbxasset://sounds/" + file;
  player.Volume = volume;
  player.Parent = parent;
  const output = new Instance("AudioDeviceOutput");
  output.Parent = player;
  const wire = new Instance("Wire");
  wire.SourceInstance = player;
  wire.TargetInstance = output;
  wire.Parent = player;
  return (speed: number) => {
    player.PlaybackSpeed = speed;
    player.TimePosition = 0;
    player.Play();
  };
}
