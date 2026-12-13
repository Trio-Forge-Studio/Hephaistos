import type { PermissionMode } from "@hephaistos/contracts";
import { Eye, Lock, Pencil, ShieldCheck, ShieldOff } from "lucide-react";

export const modes = {
  ask: {
    icon: Lock,
    label: "Supervised",
    description: "Ask before edits, commands and tool calls.",
  },
  acceptEdits: {
    icon: Pencil,
    label: "Auto-accept edits",
    description: "Allow worktree edits. Ask before commands and tool calls.",
  },
  auto: {
    icon: ShieldCheck,
    label: "Auto",
    description:
      "Let the provider approve routine actions. Ask when automatic review is unavailable.",
  },
  full: {
    icon: ShieldOff,
    label: "Full access",
    description:
      "Run commands, edits and tools without prompts. Publishing still needs your approval.",
  },
  review: {
    icon: Eye,
    label: "Review only",
    description: "Inspect code and memory. Block edits, elevated commands and Studio tools.",
  },
} satisfies Record<PermissionMode, unknown>;
