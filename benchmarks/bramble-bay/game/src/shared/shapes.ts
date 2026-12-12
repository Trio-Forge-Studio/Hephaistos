import { config } from "./config";

export function model(parent: Instance, name: string) {
  const group = new Instance("Model");
  group.Name = name;
  group.Parent = parent;
  return group;
}

type Triple = readonly [number, number, number];

export function shape(
  parent: Instance,
  name: string,
  kind: "oval" | "plank" | "disk",
  color: string,
  size: Triple,
  at: Triple,
  rotation: Triple = [0, 0, 0],
  solid = false,
) {
  const piece = new Instance("Part");
  piece.Name = name;
  piece.Anchored = true;
  piece.CanCollide = solid;
  piece.CanQuery = solid;
  piece.CanTouch = false;
  piece.Material = Enum.Material.SmoothPlastic;
  piece.Color = Color3.fromHex(color);
  const tilt = CFrame.Angles(math.rad(rotation[0]), math.rad(rotation[1]), math.rad(rotation[2]));
  const origin = new CFrame(at[0], config.sea + at[1], at[2]).mul(tilt);
  if (kind === "disk") {
    piece.Shape = Enum.PartType.Cylinder;
    piece.Size = new Vector3(size[1], size[0], size[2]);
    piece.CFrame = origin.mul(CFrame.Angles(0, 0, math.pi / 2));
  } else {
    piece.Size = new Vector3(...size);
    piece.CFrame = origin;
    if (kind === "oval") {
      const mesh = new Instance("SpecialMesh");
      mesh.Name = "Mesh";
      mesh.MeshType = Enum.MeshType.Sphere;
      mesh.Parent = piece;
    }
  }
  piece.Parent = parent;
  return piece;
}
