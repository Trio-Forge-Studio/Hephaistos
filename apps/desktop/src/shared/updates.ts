export type UpdateState =
  | { status: "unavailable" }
  | { status: "checking" }
  | { status: "current" }
  | { status: "downloading"; version: string; percent: number }
  | { status: "ready"; version: string }
  | { status: "failed"; operation: "check" | "download" };
