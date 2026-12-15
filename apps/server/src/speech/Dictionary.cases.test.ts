import { expect, it } from "vitest";
import { correctSpelling, vocabularyFor } from "./Dictionary.ts";

type Case = {
  readonly heard: string;
  readonly fixed: string;
  readonly said?: string;
  readonly words?: readonly string[];
};

const keep = (text: string, words: readonly string[] = []): Case => ({
  heard: text,
  fixed: text,
  words,
});

const cases: readonly Case[] = [
  {
    heard:
      "Use Lua strict mode, sync the plus withrojo and SKFSO to restart RBXForge before the next playtest.",
    fixed:
      "Use Lua strict mode, sync the plus with Rojo and SKFSO to restart rbx-forge before the next playtest.",
    said: "Use Luau strict mode, sync the place with Rojo, and ask Hephaistos to restart rbx-forge before the next playtest.",
  },
  {
    heard:
      "Open the Quan Shop script and make the buy button bigger. Then run apply test. If it breaks, add a guar in the module script and run the test again.",
    fixed:
      "Open the Quan Shop script and make the buy button bigger. Then run apply test. If it breaks, add a guar in the module script and run the test again.",
    said: "Open the coin shop script and make the buy button bigger. Then run a playtest. If it breaks, add a guard in the module script and run the tests again.",
    words: ["coin shop"],
  },

  { heard: "Ask the agent to restart rbx forge.", fixed: "Ask the agent to restart rbx-forge." },
  { heard: "Is RBX-Forge still running?", fixed: "Is rbx-forge still running?" },
  { heard: "Sync the place withrojo first.", fixed: "Sync the place with Rojo first." },
  { heard: "Sync the place witrojo first.", fixed: "Sync the place with Rojo first." },
  { heard: "Witrojo running, open Studio.", fixed: "With Rojo running, open Studio." },
  { heard: "Ship it fromroblox today.", fixed: "Ship it from Roblox today." },
  {
    heard: "Install the roblox and luau tooling.",
    fixed: "Install the Roblox and Luau tooling.",
  },
  { heard: "I asked Hephaestus to open Studio.", fixed: "I asked Hephaistos to open Studio." },
  {
    heard: "Open Hephaestus's sidebar and pick the thread.",
    fixed: "Open Hephaistos's sidebar and pick the thread.",
  },
  {
    heard: "Tween the door open with TwinService.",
    fixed: "Tween the door open with TweenService.",
  },
  {
    heard: "Put the remote in ReplicatedStorge.",
    fixed: "Put the remote in ReplicatedStorage.",
  },
  {
    heard: "Move the shop logic to a ModualScript.",
    fixed: "Move the shop logic to a ModuleScript.",
  },
  { heard: "Save the coins in the Datastore.", fixed: "Save the coins in the DataStore." },
  { heard: "Players buy the sword with Robucks.", fixed: "Players buy the sword with Robux." },
  { heard: "Upload the mesh to Roblocks first.", fixed: "Upload the mesh to Roblox first." },
  { heard: "Set the Cframe of the door.", fixed: "Set the CFrame of the door." },
  { heard: "Start a play-test on the server.", fixed: "Start a playtest on the server." },
  {
    heard: "Fire the Remote Event from the client.",
    fixed: "Fire the RemoteEvent from the client.",
  },
  {
    heard: "Put the script in Server Script Service.",
    fixed: "Put the script in ServerScriptService.",
  },
  { heard: "Port the menu to Roblox TS.", fixed: "Port the menu to roblox-ts." },
  {
    heard: "Put the module in replicated storage.",
    fixed: "Put the module in ReplicatedStorage.",
  },
  {
    heard: "Move the coins to replicated storage so players see them first.",
    fixed: "Move the coins to ReplicatedStorage so players see them first.",
  },
  {
    heard: "Put the script in server script service.",
    fixed: "Put the script in ServerScriptService.",
  },
  {
    heard: "Read the keys with user input service instead.",
    fixed: "Read the keys with UserInputService instead.",
  },
  { heard: "Tween the door with tween service.", fixed: "Tween the door with TweenService." },
  { heard: "Put the button in starter gui.", fixed: "Put the button in StarterGui." },
  {
    heard: "Listen to remote events from the client.",
    fixed: "Listen to RemoteEvents from the client.",
  },
  {
    heard: "The get player data function returns nil.",
    fixed: "The getPlayerData function returns nil.",
    words: ["getPlayerData"],
  },
  {
    heard: "Set max health on the humanoid.",
    fixed: "Set MaxHealth on the humanoid.",
    words: ["MaxHealth"],
  },
  { heard: "The max health is too low.", fixed: "The MaxHealth is too low.", words: ["MaxHealth"] },
  {
    heard: "Build it with the obby kit module.",
    fixed: "Build it with the ObbyKit module.",
    words: ["ObbyKit"],
  },
  {
    heard: "The trailer opens in Zorbanya.",
    fixed: "The trailer opens in Zorbania.",
    words: ["Zorbania"],
  },
  {
    heard: "Talk to Krystal at the gate.",
    fixed: "Talk to Kristal at the gate.",
    words: ["Kristal"],
  },
  { heard: "Ask Mira for the key.", fixed: "Ask Mirra for the key.", words: ["Mirra"] },
  {
    heard: "The Braca guards the bridge.",
    fixed: "The Brakka guards the bridge.",
    words: ["Brakka"],
  },
  { heard: "Follow Orin to the docks.", fixed: "Follow Oryn to the docks.", words: ["Oryn"] },
  {
    heard: "Open the gui and give the player some xp in pvp.",
    fixed: "Open the GUI and give the player some XP in PvP.",
    words: ["GUI", "XP", "PvP"],
  },
  {
    heard: "Save it in the datastore of the Forge.",
    fixed: "Save it in the DataStore of the Forge.",
    words: ["Forge"],
  },

  {
    heard: "Use Lua strict mode.",
    fixed: "Use Lua strict mode.",
    said: "Use Luau strict mode.",
  },
  {
    heard: "Then run apply test on the server.",
    fixed: "Then run apply test on the server.",
    said: "Then run a playtest on the server.",
  },
  {
    heard: "Hephaestus opened the thread.",
    fixed: "Hephaestus opened the thread.",
    said: "Hephaistos opened the thread.",
  },
  {
    heard: "Upload it to roblocks.",
    fixed: "Upload it to roblocks.",
    said: "Upload it to Roblox.",
  },
  {
    heard: "Open the Quan Shop script.",
    fixed: "Open the Quan Shop script.",
    said: "Open the coin shop script.",
    words: ["coin shop"],
  },
  {
    heard: "Add a remote event to the module script.",
    fixed: "Add a remote event to the module script.",
    said: "Add a RemoteEvent to the ModuleScript.",
  },

  keep("Row, row, row your boat, Joe."),
  keep("Joe wants a new lure for the fishing trip."),
  keep("She rents a studio apartment with a small work space."),
  keep("My workspace is a mess and the Studio window is frozen."),
  keep("A humanoid robot walks into the room."),
  keep("Port this Lua library to Luau."),
  keep("Launch the rocket from the pad."),
  keep("The framework handles the routing."),
  keep("Robots can't climb the tower."),
  keep("Roblox is great and the Roblox server is up."),
  keep("Store the data in a data store."),
  keep("Run the tween service locally."),
  keep("Forge ahead with the plan."),
  keep("Players can play test levels on Fridays."),
  keep("Mojo is low today, Lou."),
  keep("I picked up a hobby in the lobby."),
  keep("I went online with my phone.", ["Line"]),
  keep("Mine the crystal and sell it.", ["Kristal"]),
  keep("Light up the Crystal Cave.", ["Crystalia"]),
  keep("Inject the TokenService into the shop."),
  keep("Add a GunService for the blasters."),
  keep("Hephaistos runs the playtest in Rojo."),
  keep("Read src/rojo.json and default.project.json."),
  keep("I will forge a new sword. The moon is up.", ["Forge", "Moon"]),
  keep("He forges blades under the moon's light.", ["Forge", "Moon"]),
  keep("Meet me at the coin shop.", ["Coin Shop"]),
  keep("The Forge opens when the Moon is up.", ["Forge", "Moon"]),
  keep("Kai said hi to the kai fish.", ["Kai"]),
  keep("The Mood Ring is on sale.", ["Moon"]),
  keep("Ask Nora about the map.", ["Mora"]),
  keep("More players joined, so I need more time.", ["Mora"]),
  keep("Talk to Bram at the gate.", ["Brakka"]),
  keep("Ask Erin about it.", ["Oryn"]),
  keep("Ask Mike for the key.", ["Mira"]),
  keep("Bobby met a nobby man in the lobby.", ["Lobby"]),
  keep("Witline is a new mode.", ["Line"]),
  keep("The wither rose fell into the moat."),
  keep("I need to run service tests tonight."),
  keep("We ran out of server storage last week."),
  keep("Replicated storage systems are hard to build."),
  keep("The remote event was cancelled because of the rain."),
  keep("Save it to data store backups."),
  keep("Use a module script for the shop."),
  keep("Open src/server/shop.luau and check player:GetAttribute first."),
  keep("Edit shop.luau, then run the luau.json check.", ["ShopLuau"]),
];

it.each(cases)("$heard", ({ heard, fixed, words = [] }) => {
  expect(correctSpelling(heard, vocabularyFor(words))).toBe(fixed);
});
