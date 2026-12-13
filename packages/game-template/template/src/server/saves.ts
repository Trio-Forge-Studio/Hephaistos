// @game-feature saved-progress Progression | Saved progress | Returning players pick up where they left off with their last saved score.
// @game-depends saved-progress -> starting-score

import { RunService } from "@rbxts/services";
import { config } from "shared/config";
import { increment } from "shared/state";
import { grant, type Save } from "./purchases";
import ProfileStore from "./vendor/profile-store/ProfileStore";

const persistent = ProfileStore.New<Save>("CounterV1", {
  count: config.startingCount,
  receipts: {},
});
const store = RunService.IsStudio() ? persistent.Mock : persistent;

function valid(data: Save) {
  if (!typeIs(data, "table") || !typeIs(data.count, "number") || !typeIs(data.receipts, "table"))
    return false;
  for (const [id, granted] of pairs(data.receipts)) {
    if (!typeIs(id, "string") || granted !== true) return false;
  }
  return data.count >= 0 && data.count < math.huge && data.count % 1 === 0;
}

export function load(player: Player, ended: () => void) {
  const deadline = os.clock() + 120;
  const profile = store.StartSessionAsync(tostring(player.UserId), {
    Cancel: () => !player.Parent || os.clock() >= deadline,
  });
  if (!profile) return;
  if (!player.Parent || !valid(profile.Data)) {
    profile.EndSession();
    return;
  }
  profile.AddUserId(player.UserId);
  profile.OnSessionEnd.Connect(ended);
  return {
    active: () => profile.IsActive(),
    close: () => profile.EndSession(),
    read: () => ({ count: profile.Data.count }),
    press() {
      profile.Data = { ...profile.Data, ...increment(profile.Data, config.perPress) };
    },
    purchase(id: string, product: number) {
      if (profile.LastSavedData.receipts[id]) return true;
      const amount = config.products.get(product);
      if (amount === undefined) return false;
      profile.Data = grant(profile.Data, id, amount);
      profile.Save();
      const saveDeadline = os.clock() + 30;
      while (profile.IsActive() && !profile.LastSavedData.receipts[id] && os.clock() < saveDeadline)
        task.wait(0.25);
      return profile.LastSavedData.receipts[id] === true;
    },
  };
}

export type Session = NonNullable<ReturnType<typeof load>>;
