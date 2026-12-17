import { useMessages } from "./i18n/runtime.ts";
import { Switch } from "@base-ui/react/switch";
import { Dialog } from "@base-ui/react/dialog";
import type { Provider } from "@rofoundry/contracts";
import { X } from "lucide-react";
import codex from "./assets/codex.png";
import claude from "./assets/claude.svg";

export function ProviderMark({ id, size = 20 }: { id: Provider; size?: number }) {
  if (id === "claude") {
    return <img width={size} height={size} className="shrink-0" alt="" src={claude} />;
  }
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 bg-current"
      style={{ width: size, height: size, mask: `url("${codex}") center / contain no-repeat` }}
    />
  );
}

export function Close() {
  const t = useMessages();
  return (
    <Dialog.Close className="icon" data-action="close" aria-label={t.settings.close}>
      <X size={17} />
    </Dialog.Close>
  );
}

export function Toggle({
  label,
  checked,
  set,
  disabled,
}: {
  label: string;
  checked: boolean;
  set: (on: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <Switch.Root
      className="switch"
      aria-label={label}
      checked={checked}
      onCheckedChange={set}
      disabled={disabled}
    >
      <Switch.Thumb className="switch-thumb" />
    </Switch.Root>
  );
}
