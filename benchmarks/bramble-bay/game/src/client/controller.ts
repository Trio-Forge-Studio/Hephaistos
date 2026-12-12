import { Controller, type OnStart } from "@flamework/core";
import { atom } from "@rbxts/charm";
import {
  Players,
  ReplicatedStorage,
  RunService,
  StarterGui,
  UserInputService,
  Workspace,
} from "@rbxts/services";
import { mount } from "@rbxts/vide";
import { config } from "shared/config";
import { snapshot, throwEvent, type Flight, type Score } from "shared/network";
import { golden, start, type Result } from "shared/rules";
import type { TextKey } from "shared/text";
import { Aim, follow, onPier, playerRoot } from "./aim";
import { Hud, type HudState } from "./hud";
import { Scene } from "./scene";

function readScore(player: Player): Score {
  const count = (name: string) => {
    const value = player.GetAttribute(name);
    return typeIs(value, "number") ? value : 0;
  };
  return {
    catches: count("Catches"),
    trust: count("Trust"),
    eggs: count("Eggs"),
    streak: count("Streak"),
    charges: count("Charges"),
    throws: count("Throws"),
    gain: count("Gain"),
    deadline: count("Deadline"),
    crossed: player.GetAttribute("Crossed") === true,
    last: player.GetAttribute("LastResult") as Result,
  };
}

function hintFor(score: Score, onDock: boolean, aiming: boolean): TextKey {
  if (score.deadline > 0) return score.crossed ? "return" : "bridge";
  if (aiming && onDock) return "release";
  if (score.charges >= config.nestCost && (!onDock || score.eggs === 0)) return "raid";
  if (!onDock) return "dock";
  if (score.last === "Miss") return "retry";
  if (golden(score.streak)) return "golden";
  if (score.eggs > 0 && score.trust >= config.trustGoal) return "win";
  if (score.charges >= config.nestCost) return "raid";
  if (score.catches > 0) return "second";
  if (UserInputService.PreferredInput === Enum.PreferredInput.Touch) return "tap";
  return UserInputService.PreferredInput === Enum.PreferredInput.Gamepad ? "pad" : "mouse";
}

function reward(before: Score, after: Score): TextKey {
  if (
    after.eggs > 0 &&
    after.trust >= config.trustGoal &&
    (before.eggs === 0 || before.trust < config.trustGoal)
  )
    return "crown";
  if (after.eggs === 1 && before.eggs === 0) return "buddy";
  if (after.catches !== before.catches || after.eggs !== before.eggs || after.last !== before.last)
    return after.last;
  if (after.last === "Miss" && after.throws === before.throws) return "Miss";
  return "Ready";
}

@Controller({})
export class BayController implements OnStart {
  onStart() {
    const player = Players.LocalPlayer;
    const remote = ReplicatedStorage.WaitForChild(throwEvent);
    const bay = Workspace.WaitForChild("BrambleBay");
    assert(remote.IsA("RemoteEvent") && bay.IsA("Model"));
    const hud = atom<HudState>({
      score: snapshot(start()),
      hint: "loading",
      seconds: 0,
      toast: "Ready",
    });
    mount(() => Hud(hud), player.WaitForChild("PlayerGui"));
    StarterGui.SetCoreGuiEnabled(Enum.CoreGuiType.PlayerList, false);
    const aim = new Aim(player, remote);
    const scene = new Scene(bay, player.UserId);
    remote.OnClientEvent.Connect((flight: Flight) => scene.launch(flight));
    let revision: unknown;
    let toastUntil = 0;
    RunService.RenderStepped.Connect((dt) => {
      const now = Workspace.GetServerTimeNow();
      const epoch = bay.GetAttribute("TideEpoch");
      const current = player.GetAttribute("Revision");
      if (!typeIs(epoch, "number") || !typeIs(current, "number")) return;
      const previous = hud();
      const score = revision === current ? previous.score : readScore(player);
      let toast: TextKey = now < toastUntil ? previous.toast : "Ready";
      if (revision !== current) {
        const message = reward(previous.score, score);
        if (message !== "Ready") {
          toastUntil = now + (message === "crown" || message === "buddy" ? 2.6 : 1.1);
          toast = message;
          scene.react(score);
        }
        revision = current;
      }
      const root = playerRoot(player);
      const camera = Workspace.CurrentCamera;
      const onDock = onPier(root);
      const hint = root ? hintFor(score, onDock, aim.holding()) : "loading";
      const seconds = math.max(0, math.ceil(score.deadline - now));
      if (
        score !== previous.score ||
        seconds !== previous.seconds ||
        hint !== previous.hint ||
        toast !== previous.toast
      ) {
        hud({ score, hint, seconds, toast });
      }
      if (!camera) return;
      const position = root?.Position ?? new Vector3(config.home.x, config.sea + 4, config.home.z);
      follow(camera, position, score.deadline > 0, dt);
      const ready = onDock && score.deadline === 0 && aim.ready(now);
      const target = ready ? aim.target(camera, dt) : undefined;
      scene.draw(now, now - epoch, position, score, ready, target, aim.holding());
    });
  }
}
