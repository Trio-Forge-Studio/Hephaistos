import { Flamework } from "@flamework/core";
import { greeting } from "shared/greeting";

Flamework.addPaths("src/server");
Flamework.ignite();
print(greeting("server"));
