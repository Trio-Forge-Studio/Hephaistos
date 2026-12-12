import { Flamework } from "@flamework/core";
import Log from "@rbxts/log";
import { startLog } from "shared/log";

startLog("client");
Flamework.addPaths("src/client");
Flamework.ignite();
Log.Info("Counter client started");
