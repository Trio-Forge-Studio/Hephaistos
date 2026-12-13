import { expect, it } from "vitest";
import { parseDistributions } from "./Engines.ts";

it("lists only usable WSL2 distributions across translated Windows output", () => {
  const output = [
    "  NOM                   ÉTAT           VERSION",
    "* Debian                En cours       2",
    "  Ubuntu-24.04          Stopped        2",
    "  Legacy                Stopped        1",
    "  docker-desktop-data   Running        2",
    "  ../escape             Running        2",
    "  --system              Running        2",
    "  Debian                Running        2",
  ].join("\r\n");
  expect(parseDistributions(output.split("").join("\0"))).toEqual(["Debian", "Ubuntu-24.04"]);
});
