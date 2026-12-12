import Log, { Logger, LogEvent } from "@rbxts/log";
import { HttpService } from "@rbxts/services";

export function logLine(event: LogEvent): string {
  return `@log ${HttpService.JSONEncode(event)}`;
}

export function startLog(side: "server" | "client") {
  Log.SetLogger(
    Logger.configure()
      .EnrichWithProperty("Side", side)
      .WriteToCallback((event) => print(logLine(event)))
      .Create(),
  );
}
