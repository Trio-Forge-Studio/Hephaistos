export type UpdateTrack = "stable" | "canary";

export const isUpdateTrack = (value: unknown): value is UpdateTrack =>
  value === "stable" || value === "canary";

export type UpdateSnapshot = UpdateState & { track: UpdateTrack };

export const trackLocked = ({ status }: UpdateState) =>
  status === "checking" || status === "downloading" || status === "ready";

export type UpdateState =
  | { status: "unavailable" }
  | { status: "checking" }
  | { status: "current" }
  | { status: "downloading"; version: string; percent: number }
  | { status: "ready"; version: string }
  | { status: "failed"; operation: "check" | "download" };
