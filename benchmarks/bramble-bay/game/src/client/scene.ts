import { GuiService, Workspace } from "@rbxts/services";
import { config } from "shared/config";
import { arc, fruitOrigin, targetAt } from "shared/motion";
import type { Flight, Score } from "shared/network";
import { golden, grade } from "shared/rules";
import { model, shape } from "shared/shapes";
import { berry, chick, crown, prize, sound } from "./props";

const red = Color3.fromHex("FF285D");
const gold = Color3.fromHex("FFD332");
const mint = Color3.fromHex("4BFFD3");
const white = Color3.fromHex("FFF8DC");

function group(parent: Instance, name: string) {
  const child = parent.WaitForChild(name);
  assert(child.IsA("Model"));
  return child;
}

function hide(object: Model, parent: Model, hidden: boolean) {
  const destination = hidden ? undefined : parent;
  if (object.Parent !== destination) object.Parent = destination;
}

function projectile(parent: Model) {
  const { prop, fruit } = berry(parent);
  const trail = new Instance("Trail");
  const start = new Instance("Attachment");
  const tip = new Instance("Attachment");
  start.Position = new Vector3(0, 0.39, 0);
  tip.Position = new Vector3(0, -0.39, 0);
  start.Parent = fruit;
  tip.Parent = fruit;
  trail.Attachment0 = start;
  trail.Attachment1 = tip;
  trail.Lifetime = 0.2;
  trail.LightEmission = 0.4;
  trail.FaceCamera = true;
  trail.Transparency = new NumberSequence(0.08, 1);
  trail.Parent = fruit;
  prop.Parent = undefined;
  return { prop, fruit, trail };
}

interface Shot {
  readonly visual: ReturnType<typeof projectile>;
  flight?: Flight;
}

export class Scene {
  private readonly fx = model(Workspace, "BrambleEffects");
  private readonly pippin: Model;
  private readonly raft: Model;
  private readonly pad: CFrame;
  private readonly egg: Instance;
  private readonly arrows: Model[] = [];
  private readonly crown: Part[];
  private readonly carried = prize(this.fx);
  private readonly chick = chick(this.fx);
  private readonly hand = berry(this.fx);
  private readonly dots = new Array<Part>();
  private readonly confetti = new Array<Part>();
  private readonly shots = new Array<Shot>();
  private readonly eyes = new Array<SpecialMesh>();
  private readonly glints = new Array<BasePart>();
  private readonly mouth: SpecialMesh;
  private readonly tongue: BasePart;
  private readonly chime = sound(this.fx, "volume_slider.ogg", 0.42);
  private readonly whoosh = sound(this.fx, "action_jump.mp3", 0.3);
  private readonly splash = sound(this.fx, "impact_water.mp3", 0.18);
  private lastBite = -1;
  private burstTime = -1;
  private burstPosition = Vector3.zero;
  private crowned?: boolean;
  private carrying?: boolean;

  constructor(
    bay: Model,
    private readonly owner: number,
  ) {
    this.pippin = group(bay, "Pippin");
    this.raft = group(bay, "Raft");
    this.pad = this.raft.GetPivot();
    this.egg = group(bay, "Nest").WaitForChild("Egg");
    for (const step of group(bay, "SunstoneTrail").GetChildren()) {
      if (step.IsA("Model") && step.Name === "Arrow") this.arrows.push(step);
    }
    this.crown = crown(this.pippin);
    const mouth = this.pippin.WaitForChild("Mouth").WaitForChild("Mesh");
    const tongue = this.pippin.WaitForChild("Tongue");
    assert(mouth.IsA("SpecialMesh") && tongue.IsA("BasePart"));
    this.mouth = mouth;
    this.tongue = tongue;
    for (const part of this.pippin.GetChildren()) {
      if (part.Name === "Eye") {
        const mesh = part.FindFirstChildOfClass("SpecialMesh");
        if (mesh) this.eyes.push(mesh);
      } else if (part.IsA("BasePart") && (part.Name === "Glint" || part.Name === "Spark")) {
        this.glints.push(part);
      }
    }
    for (let i = 0; i < 11; i++) {
      const w = i === 10 ? 0.54 : 0.22;
      const dot = shape(this.fx, "Guide", "oval", "FFFFFF", [w, w, w], [0, 0, 0]);
      dot.Material = Enum.Material.Neon;
      dot.CastShadow = false;
      this.dots.push(dot);
    }
    for (let i = 0; i < 13; i++) {
      const color = ["FF4B85", "FFE355", "38E6BB", "FFF7B9"][i % 4];
      const piece = shape(this.fx, "Confetti", "plank", color, [0.33, 0.65, 0.16], [0, 0, 0]);
      piece.CastShadow = false;
      piece.Transparency = 1;
      this.confetti.push(piece);
    }
  }

  launch(flight: Flight) {
    let shot = this.shots.find((item) => item.flight === undefined);
    if (!shot && this.shots.size() < 8) {
      shot = { visual: projectile(this.fx) };
      this.shots.push(shot);
    }
    if (!shot && flight.owner === this.owner) shot = this.shots[0];
    if (!shot) return;
    if (flight.owner === this.owner) this.whoosh(flight.gold ? 1.75 : 1.44);
    const { prop, fruit, trail } = shot.visual;
    fruit.Color = flight.gold ? gold : red;
    trail.Color = new ColorSequence(fruit.Color, white);
    trail.Clear();
    prop.PivotTo(new CFrame(flight.origin));
    prop.Parent = this.fx;
    shot.flight = flight;
  }

  react(score: Score) {
    if (score.gain > 0 || score.last === "Taken") {
      this.chime(score.last === "Banked" ? 1.85 : 1.1 + math.min(0.5, score.streak * 0.1));
      if (score.last === "Banked" || score.last === "Taken") {
        this.burstTime = Workspace.GetServerTimeNow();
        const point = score.last === "Taken" ? config.nest : config.home;
        this.burstPosition = new Vector3(point.x, config.sea + 5, point.z);
      }
    } else {
      this.splash(score.last === "Miss" ? 1.7 : 1.15);
    }
  }

  private animateShots(now: number) {
    let opening = 0;
    for (const shot of this.shots) {
      const flight = shot.flight;
      if (!flight) continue;
      const t = math.max(0, (now - flight.launched) / config.flightSeconds);
      const caught = flight.grade !== "Miss";
      if (t >= 1 && (caught || t > 1.55)) {
        if (caught) {
          this.lastBite = now;
          this.burstTime = now;
          this.burstPosition = flight.target;
        }
        shot.visual.prop.Parent = undefined;
        shot.flight = undefined;
      } else {
        const position = arc(flight.origin, flight.target, t);
        shot.visual.prop.PivotTo(new CFrame(position).mul(CFrame.Angles(0, t * 5, t * 3)));
        if (caught) opening = math.max(opening, t);
      }
    }
    return opening;
  }

  private animatePet(now: number, elapsed: number, open: number) {
    const mouth = targetAt(elapsed);
    const bite = now - this.lastBite;
    const hop = math.sin(math.pi * math.clamp(bite / 0.46, 0, 1));
    const bob = mouth.Y - config.sea - config.mouthY;
    this.raft.PivotTo(this.pad.add(new Vector3(mouth.X, bob, 0)));
    const reduced = GuiService.ReducedMotionEnabled;
    const tilt = reduced ? 0 : math.sin(elapsed * 1.7) * 0.042;
    this.pippin.PivotTo(
      new CFrame(mouth.add(new Vector3(0, reduced ? 0 : hop * 0.94, 0))).mul(
        CFrame.Angles(0, 0, tilt),
      ),
    );
    const blink = bite < 0.28 || elapsed % 3.8 < 0.13;
    for (const eye of this.eyes) eye.Scale = blink ? new Vector3(1, 0.12, 1) : Vector3.one;
    for (const glint of this.glints) glint.LocalTransparencyModifier = blink ? 1 : 0;
    const chew = bite < 0.34;
    this.mouth.Scale = new Vector3(1 + open * 0.38, chew ? 0.21 : 0.81 + open * 0.84, 1);
    this.tongue.LocalTransparencyModifier = chew ? 1 : 0;
    const t = (now - this.burstTime) / 0.61;
    for (let i = 0; i < this.confetti.size(); i++) {
      const piece = this.confetti[i];
      if (t >= 1 || reduced) {
        if (piece.Transparency < 1) piece.Transparency = 1;
        continue;
      }
      const a = (2 * math.pi * i) / this.confetti.size();
      const w = (3 + (i % 4)) * t;
      const delta = new Vector3(
        math.cos(a) * w,
        9 * t - 10 * t * t + math.sin(a) * w,
        math.sin(a * 2) * w,
      );
      piece.CFrame = new CFrame(this.burstPosition.add(delta)).mul(CFrame.Angles(t * 6, a, t * 8));
      piece.Transparency = t * t;
    }
  }

  private progress(now: number, position: Vector3, score: Score) {
    const carrying = score.deadline > 0;
    const crowned = score.eggs > 0 && score.trust >= config.trustGoal;
    if (this.crowned !== crowned) {
      this.crowned = crowned;
      for (const part of this.crown) part.Transparency = crowned ? 0 : 1;
    }
    if (this.carrying !== carrying) {
      if (this.carrying !== undefined || carrying) {
        for (const arrow of this.arrows)
          arrow.PivotTo(arrow.GetPivot().mul(CFrame.Angles(0, math.pi, 0)));
      }
      this.carrying = carrying;
      if (this.egg.IsA("BasePart")) this.egg.LocalTransparencyModifier = carrying ? 1 : 0;
      for (const dot of this.egg.GetChildren()) {
        if (dot.IsA("BasePart")) dot.LocalTransparencyModifier = carrying ? 1 : 0;
      }
    }
    hide(this.carried, this.fx, !carrying);
    hide(this.chick, this.fx, score.eggs === 0);
    const float = math.sin(now * 4.5) * 0.21;
    if (carrying) this.carried.PivotTo(new CFrame(position.add(new Vector3(0, 4.4 + float, 0))));
    if (score.eggs > 0)
      this.chick.PivotTo(new CFrame(position.add(new Vector3(-2.2, 1.24 + float, 1.2))));
  }

  draw(
    now: number,
    elapsed: number,
    position: Vector3,
    score: Score,
    ready: boolean,
    aim: Vector3 | undefined,
    holding: boolean,
  ) {
    this.animatePet(now, elapsed, this.animateShots(now));
    this.progress(now, position, score);
    const origin = fruitOrigin(position);
    hide(this.hand.prop, this.fx, !ready);
    if (ready) {
      this.hand.fruit.Color = golden(score.streak) ? gold : red;
      this.hand.prop.PivotTo(new CFrame(origin.add(new Vector3(0, holding ? 0.46 : 0, 0))));
    }
    const distance = aim?.sub(targetAt(elapsed + config.flightSeconds)).Magnitude;
    const result = grade(distance ?? math.huge);
    const color = result === "Perfect" ? gold : result === "Catch" ? mint : white;
    for (let i = 0; i < this.dots.size(); i++) {
      const dot = this.dots[i];
      if (!aim) {
        if (dot.Transparency < 1) dot.Transparency = 1;
        continue;
      }
      dot.Transparency = holding ? 0.05 : 0.34;
      dot.Color = color;
      dot.Position = arc(origin, aim, (i + 1) / this.dots.size());
    }
  }
}
