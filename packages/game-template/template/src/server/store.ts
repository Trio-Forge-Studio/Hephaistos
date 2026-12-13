// @game-feature purchase-rewards Economy | Purchase rewards | Purchases can add points to a player's score. No products are set up yet.
// @game-depends purchase-rewards -> duplicate-protection

import { Service, type OnStart } from "@flamework/core";
import { atom, type Atom } from "@rbxts/charm";
import { server } from "@rbxts/charm-sync";
import { Janitor } from "@rbxts/janitor";
import { MarketplaceService, Players } from "@rbxts/services";
import { Message, network, signalKey, type Signals } from "shared/network";
import type { State } from "shared/state";
import { text } from "shared/text";
import { load, type Session } from "./saves";

interface Account {
  readonly lifetime: Janitor;
  ready: boolean;
  session?: Session;
  state?: Atom<State>;
}

@Service({})
export class StoreService implements OnStart {
  private readonly accounts = new Map<Player, Account>();

  private sync(player: Player, account: Account) {
    if (!account.ready || !account.session || account.state) return;
    account.state = atom(account.session.read());
    server.addSignalsToClient(player, { [signalKey(player)]: account.state });
    account.lifetime.Add(() => server.removeClient(player), true);
  }

  private join(player: Player) {
    if (this.accounts.has(player) || player.Parent !== Players) return;
    const account: Account = { lifetime: new Janitor(), ready: false };
    this.accounts.set(player, account);
    const failed = () => {
      if (this.accounts.has(player)) player.Kick(text("unavailable"));
    };
    const [ok, session] = pcall(() => load(player, failed));
    if (!ok || !session) return failed();
    if (!this.accounts.has(player)) return session.close();
    account.session = session;
    account.lifetime.Add(session.close, true);
    this.sync(player, account);
  }

  onStart() {
    server.connect<Signals>((player, payloads) =>
      network.client.emit(player, Message.Sync, { payloads }),
    );
    Players.PlayerAdded.Connect((player) => this.join(player));
    Players.PlayerRemoving.Connect((player) => {
      const account = this.accounts.get(player);
      this.accounts.delete(player);
      account?.lifetime.Destroy();
    });
    network.server.on(Message.Ready, (player) => {
      const account = this.accounts.get(player);
      if (!account) return;
      account.ready = true;
      this.sync(player, account);
    });
    network.server.on(Message.Press, (player) => {
      const account = this.accounts.get(player);
      if (!account?.state || !account.session?.active()) return;
      account.session.press();
      account.state(account.session.read());
    });
    for (const player of Players.GetPlayers()) task.spawn(() => this.join(player));
    MarketplaceService.ProcessReceipt = ({ PlayerId, ProductId, PurchaseId }) => {
      const player = Players.GetPlayerByUserId(PlayerId);
      const retry = Enum.ProductPurchaseDecision.NotProcessedYet;
      if (!player) return retry;
      while (player.Parent === Players && !this.accounts.get(player)?.session) task.wait(0.25);
      const account = this.accounts.get(player);
      if (!account?.session?.active() || !account.session.purchase(PurchaseId, ProductId))
        return retry;
      account.state?.(account.session.read());
      return Enum.ProductPurchaseDecision.PurchaseGranted;
    };
  }
}
