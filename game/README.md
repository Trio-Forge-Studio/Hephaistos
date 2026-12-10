# Nest Raid

Nest Raid is a small game about eggs. Six nests stand in a ring around a hatchery. A player buys an egg at a stall, carries it home, and the egg then pays coins every second. A player can also steal an egg from another nest and lock their own nest for 20 seconds. Two nests belong to bots, so one player alone has something to steal.

The game exists to give the trials something real to measure. It uses the libraries that Hephaistos plans for every game.

| Job | Library | Version |
|---|---|---|
| Compiler | roblox-ts | 3.0.0 |
| Framework | Flamework | 1.3.2 |
| Networking | Tether | 1.4.21 |
| State | Charm, with charm-sync | 0.11.1 and 0.4.1 |
| UI | Vide, with vide-charm | 0.6.1 and 0.4.1 |
| Motion | Ripple, with vide-ripple | 0.10.2 |
| Cleanup | Janitor | 1.18.3-ts.0 |
| Saves | ProfileStore, copied from its repository | Commit [9580f7c](https://github.com/MadStudioRoblox/ProfileStore/commit/9580f7c59cd3c04808e43c92e24b9afaefba679b) |

The code keeps four properties:

- **One store owns the game state.** A Charm atom on the server holds the world, and charm-sync sends it to each client through a Tether message.
- **One pure module holds the rules.** `game/src/shared/rules.ts` takes a world and a command and returns the next world. It touches no Instance and no clock.
- **An egg has exactly one location.** It is in a slot of a nest or in the hands of a player, never both.
- **One service knows the save library.** `game/src/server/saves-service.ts` loads the save of a player who arrives and writes it when it changes. The library sits behind an adapter in `game/src/server/saves/`.

A player keeps their coins and their eggs from one visit to the next. In a Studio playtest, the saves stay in memory and end with the playtest.

An egg belongs to a nest from the moment a player pays for it. It stays with that nest until a raider places it in another nest, the owner sells it, or the owner dies with it in their hands before they place it. So the save of a player also holds two kinds of egg that are in no slot:

- **A bought egg that its owner still carries.** The save keeps it in the first free slot of the nest. A stall refuses the sale when the nest has no free slot, so that slot exists.
- **An egg in the hands of a raider.** The raid is not complete, so the save of the victim keeps the egg in the slot it came from. The egg moves to the save of the raider when the raider places it in their own nest.

When a player leaves, their nest empties, and a raider who carries one of its eggs loses that egg. The rule has two limits:

- **A player can leave to cancel a raid on their nest.** The egg comes back with them on their next visit. The test game accepts that.
- **A player who dies with a bought egg in their hands still loses it.** The rule covers a player who leaves, and it changes no rule that moves an egg in the world.

The game builds every Instance in code and uses no asset.
