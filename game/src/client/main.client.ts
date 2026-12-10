import { Flamework } from "@flamework/core";
import { greeting } from "shared/greeting";

Flamework.addPaths("src/client");
Flamework.ignite();
print(greeting("client"));
