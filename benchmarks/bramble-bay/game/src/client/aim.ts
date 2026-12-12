import { GuiService, UserInputService, Workspace } from "@rbxts/services";
import { config } from "shared/config";
import { canThrow } from "shared/rules";

export function playerRoot(player: Player) {
  const part = player.Character?.FindFirstChild("HumanoidRootPart");
  if (part?.IsA("BasePart")) return part;
}

export function onPier(root: BasePart | undefined) {
  if (!root) return false;
  const pos = root.Position;
  return canThrow(pos.X, pos.Y - config.sea, pos.Z);
}

export class Aim {
  private touch?: InputObject;
  private pressed = false;
  private sequence = 0;
  private stick = new Vector2(0, config.mouthY);
  private nextThrow = 0;

  constructor(
    private readonly player: Player,
    private readonly remote: RemoteEvent,
  ) {
    const context = new Instance("InputContext");
    context.Name = "BrambleControls";
    const toss = new Instance("InputAction");
    toss.Name = "Toss";
    toss.Type = Enum.InputActionType.Bool;
    for (const key of [Enum.KeyCode.MouseLeftButton, Enum.KeyCode.ButtonR2, Enum.KeyCode.F]) {
      const binding = new Instance("InputBinding");
      binding.KeyCode = key;
      binding.Parent = toss;
    }
    toss.Pressed.Connect(() => {
      if (!UserInputService.GetFocusedTextBox() && !GuiService.MenuIsOpen) this.pressed = true;
    });
    toss.Released.Connect(() => {
      if (this.pressed) this.throwBerry();
      this.pressed = false;
    });
    toss.Parent = context;
    context.Enabled = true;
    context.Parent = player.WaitForChild("PlayerScripts");
    UserInputService.TouchStarted.Connect((input, processed) => {
      if (processed || this.touch || GuiService.MenuIsOpen) return;
      const camera = Workspace.CurrentCamera;
      if (!camera || input.Position.Y > camera.ViewportSize.Y * 0.62) return;
      this.touch = input;
    });
    UserInputService.TouchEnded.Connect((input) => {
      if (input !== this.touch) return;
      this.throwBerry();
      this.touch = undefined;
    });
    UserInputService.WindowFocusReleased.Connect(() => {
      this.touch = undefined;
      this.pressed = false;
    });
  }

  holding() {
    return this.pressed || this.touch !== undefined;
  }

  ready(now: number) {
    return now >= this.nextThrow;
  }

  target(camera: Camera, dt: number) {
    const mode = UserInputService.PreferredInput;
    if (mode === Enum.PreferredInput.Gamepad) {
      for (const stick of UserInputService.GetGamepadState(Enum.UserInputType.Gamepad1)) {
        if (stick.KeyCode !== Enum.KeyCode.Thumbstick2 || stick.Position.Magnitude < 0.15) continue;
        this.stick = new Vector2(
          math.clamp(this.stick.X + stick.Position.X * dt * 13, -12, 12),
          math.clamp(this.stick.Y + stick.Position.Y * dt * 13, 1, 13),
        );
      }
      return new Vector3(this.stick.X, config.sea + this.stick.Y, config.mouthZ);
    }
    let ray: Ray;
    if (this.touch) {
      const pos = this.touch.Position;
      ray = camera.ScreenPointToRay(pos.X, pos.Y);
    } else {
      if (mode === Enum.PreferredInput.Touch) return;
      const pos = UserInputService.GetMouseLocation();
      ray = camera.ViewportPointToRay(pos.X, pos.Y);
    }
    if (ray.Direction.Z >= -0.02) return;
    const aim = ray.Origin.add(ray.Direction.mul((config.mouthZ - ray.Origin.Z) / ray.Direction.Z));
    if (math.abs(aim.X) > 24 || aim.Y < config.sea - 3 || aim.Y > config.sea + 21) return;
    return new Vector3(
      math.clamp(aim.X, -21, 21),
      math.clamp(aim.Y, config.sea + 0.1, config.sea + 17.9),
      config.mouthZ,
    );
  }

  private throwBerry() {
    const camera = Workspace.CurrentCamera;
    const now = Workspace.GetServerTimeNow();
    if (
      !camera ||
      !this.ready(now) ||
      GuiService.MenuIsOpen ||
      this.player.GetAttribute("Carrying")
    )
      return;
    if (!onPier(playerRoot(this.player))) return;
    const aim = this.target(camera, 0);
    if (!aim) return;
    this.nextThrow = now + config.cooldown + 0.03;
    this.remote.FireServer(++this.sequence, aim);
  }
}

export function follow(camera: Camera, player: Vector3, returning: boolean, dt: number) {
  const dx = math.abs(player.X);
  const trail = math.clamp((dx - 6) / 11, 0, 1);
  const offDock = math.clamp(math.abs(player.Z - 17) / 14 - 0.65, 0, 1);
  const overhead = math.max(trail, offDock, returning ? 1 : 0);
  const portrait = camera.ViewportSize.Y > camera.ViewportSize.X;
  const height = config.sea + 13 + overhead * (portrait ? 26 : 20);
  const focusX = player.X * (0.32 + 0.68 * overhead);
  const focusZ = returning ? player.Z + 6 : player.Z - 12 * (1 - overhead);
  const eye = new Vector3(focusX, height, player.Z + (returning ? 20 : 16));
  const look = new Vector3(focusX, config.sea + 4, focusZ);
  const desired = CFrame.lookAt(eye, look);
  const smooth =
    camera.CameraType === Enum.CameraType.Scriptable &&
    camera.CFrame.Position.sub(eye).Magnitude < 40;
  camera.CameraType = Enum.CameraType.Scriptable;
  camera.FieldOfView = portrait ? 62 : 49;
  camera.CFrame = smooth ? camera.CFrame.Lerp(desired, 1 - math.exp(-dt * 11)) : desired;
  camera.Focus = new CFrame(look);
}
