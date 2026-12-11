import { Flamework } from "@flamework/core";
import Log from "@rbxts/log";
import { startLog } from "shared/log";

startLog("server");
Flamework.addPaths("src/server");
Flamework.ignite();
Log.Info("Counter server started");
