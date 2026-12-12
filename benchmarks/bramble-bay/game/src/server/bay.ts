import { Service, type OnStart } from "@flamework/core";
import { Players, ReplicatedStorage, RunService, Workspace } from "@rbxts/services";
import { config } from "shared/config";
import { fruitOrigin, targetAt } from "shared/motion";
import { snapshot, throwEvent, type Flight } from "shared/network";
import { advance, canThrow, golden, grade, launch, start, zoneAt, type State } from "shared/rules";
import { buildBay, lightBay } from "shared/world";

interface Session {
  state: State;
  sequence: number;
  nextThrow: number;
  nextRequest: number;
  revision: number;
}

function livingRoot(player: Player) {
  const character = player.Character;
  const root = character?.FindFirstChild("HumanoidRootPart");
  const human = character?.FindFirstChildOfClass("Humanoid");
  if (root?.IsA("BasePart") && root.IsDescendantOf(Workspace) && human && human.Health > 0)
    return root;
}

function publish(player: Player, session: Session, state: State) {
  session.state = state;
  const score = snapshot(state);
  player.SetAttribute("Catches", score.catches);
  player.SetAttribute("Trust", score.trust);
  player.SetAttribute("Streak", score.streak);
  player.SetAttribute("Eggs", score.eggs);
  player.SetAttribute("Charges", score.charges);
  player.SetAttribute("Carrying", score.deadline > 0);
  player.SetAttribute("Deadline", score.deadline);
  player.SetAttribute("Crossed", score.crossed);
  player.SetAttribute("Throws", score.throws);
  player.SetAttribute("Gain", score.gain);
  player.SetAttribute("LastResult", score.last);
  player.SetAttribute("Revision", ++session.revision);
}

function validAim(aim: unknown): aim is Vector3 {
  return (
    typeIs(aim, "Vector3") &&
    math.abs(aim.X) <= 21 &&
    math.abs(aim.Z - config.mouthZ) < 0.1 &&
    aim.Y >= config.sea &&
    aim.Y <= config.sea + 18
  );
}

@Service({})
export class BayService implements OnStart {
  private readonly sessions = new Map<Player, Session>();

  private join(player: Player) {
    if (player.Parent !== Players || this.sessions.has(player)) return;
    const spawn = Workspace.FindFirstChild("Spawn");
    if (spawn?.IsA("SpawnLocation")) player.RespawnLocation = spawn;
    const session = { state: start(), sequence: 0, nextRequest: 0, nextThrow: 0, revision: 0 };
    this.sessions.set(player, session);
    publish(player, session, session.state);
  }

  private aim(player: Player, sequence: unknown, aim: unknown, epoch: number): Flight | undefined {
    const session = this.sessions.get(player);
    if (!session) return;
    const now = Workspace.GetServerTimeNow();
    if (now < session.nextRequest || now < session.nextThrow || session.state.phase.kind !== "free")
      return;
    session.nextRequest = now + 0.05;
    if (
      !typeIs(sequence, "number") ||
      sequence % 1 !== 0 ||
      sequence <= session.sequence ||
      sequence > 2147483647 ||
      !validAim(aim)
    )
      return;
    const position = livingRoot(player)?.Position;
    if (!position || !canThrow(position.X, position.Y - config.sea, position.Z)) return;
    const mouth = targetAt(now - epoch + config.flightSeconds);
    const result = grade(aim.sub(mouth).Magnitude);
    const flight = {
      owner: player.UserId,
      origin: fruitOrigin(position),
      target: result === "Miss" ? aim : mouth,
      launched: now,
      grade: result,
      gold: golden(session.state.streak),
    };
    session.sequence = sequence;
    session.nextThrow = now + config.cooldown;
    publish(player, session, launch(session.state, now, result));
    return flight;
  }

  private step(now: number) {
    for (const [player, session] of this.sessions) {
      const root = livingRoot(player);
      const position = root?.Position;
      const zone = position ? zoneAt(position.X, position.Y - config.sea, position.Z) : "dead";
      const updated = advance(session.state, now, zone);
      if (updated !== session.state) publish(player, session, updated);
      if (root && zone === "water") {
        root.AssemblyLinearVelocity = Vector3.zero;
        root.AssemblyAngularVelocity = Vector3.zero;
        root.CFrame = new CFrame(config.home.x, config.sea + 5, config.home.z);
      }
    }
  }

  onStart() {
    const bay = buildBay();
    lightBay();
    const epoch = Workspace.GetServerTimeNow();
    bay.SetAttribute("TideEpoch", epoch);
    Players.PlayerAdded.Connect((player) => this.join(player));
    Players.PlayerRemoving.Connect((player) => this.sessions.delete(player));
    for (const player of Players.GetPlayers()) this.join(player);
    const remote = new Instance("RemoteEvent");
    remote.Name = throwEvent;
    remote.OnServerEvent.Connect((player, sequence: unknown, aim: unknown) => {
      const flight = this.aim(player, sequence, aim, epoch);
      if (flight) remote.FireAllClients(flight);
    });
    remote.Parent = ReplicatedStorage;
    let elapsed = 0;
    RunService.Heartbeat.Connect((dt) => {
      elapsed += dt;
      if (elapsed < 1 / 20) return;
      elapsed = 0;
      this.step(Workspace.GetServerTimeNow());
    });
  }
}
