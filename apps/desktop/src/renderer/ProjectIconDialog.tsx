import { Dialog } from "@base-ui/react/dialog";
import { ProjectEmoji, type ProjectIcon } from "@hephaistos/contracts";
import * as Schema from "effect/Schema";
import { Search, X } from "lucide-react";
import { useRef, useState } from "react";

import LucideMark, { searchIcons } from "./LucideMark.tsx";

const colors = {
  Slate: "#94a3b8",
  Red: "#ef4444",
  Orange: "#f97316",
  Amber: "#f59e0b",
  Yellow: "#eab308",
  Lime: "#84cc16",
  Green: "#22c55e",
  Emerald: "#10b981",
  Teal: "#14b8a6",
  Cyan: "#06b6d4",
  Sky: "#0ea5e9",
  Blue: "#3b82f6",
  Indigo: "#6366f1",
  Violet: "#8b5cf6",
  Purple: "#a855f7",
  Fuchsia: "#d946ef",
  Pink: "#ec4899",
  Rose: "#f43f5e",
};
const emojiChoices = [
  "💻",
  "🛠️",
  "🚀",
  "🤖",
  "✨",
  "⚡",
  "🌐",
  "📱",
  "🖥️",
  "⌨️",
  "⚙️",
  "🗄️",
  "☁️",
  "📦",
  "📚",
  "🧪",
  "🔒",
  "🎮",
  "🎵",
  "🎬",
  "🗺️",
  "🛍️",
  "🔥",
  "💡",
  "🧩",
  "📊",
  "🧠",
  "🦄",
  "🐙",
  "🌱",
];
const isEmoji = Schema.is(ProjectEmoji);
const tile =
  "grid size-10 place-items-center rounded-md hover:bg-raised aria-pressed:bg-raised aria-pressed:inset-ring aria-pressed:inset-ring-edge";

export default function ProjectIconDialog({
  icon,
  save,
  close,
}: {
  icon: ProjectIcon;
  save: (icon: ProjectIcon) => Promise<boolean>;
  close: () => void;
}) {
  const [tab, setTab] = useState<"Icons" | "Emoji">(icon.kind === "emoji" ? "Emoji" : "Icons");
  const [name, setName] = useState(icon.kind === "lucide" ? icon.name : "FolderClosed");
  const [color, setColor] = useState(
    icon.kind === "lucide" && icon.color ? icon.color.toLowerCase() : colors.Blue,
  );
  const customColor = !Object.values(colors).includes(color);
  const [emoji, setEmoji] = useState(icon.kind === "emoji" ? icon.value : "");
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const value = emoji.trim();
  const valid = isEmoji(value);
  const draft: ProjectIcon =
    tab === "Emoji" ? { kind: "emoji", value } : { kind: "lucide", name, color };
  return (
    <Dialog.Portal>
      <Dialog.Backdrop forceRender className="fixed inset-0 bg-black/60 backdrop-blur-xs" />
      <Dialog.Popup
        initialFocus={input}
        className="modal flex w-[512px] flex-col !overflow-hidden !bg-canvas"
      >
        <div className="flex min-h-0 flex-col overflow-y-auto p-6">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-xl font-semibold tracking-tight">
              Choose project icon
            </Dialog.Title>
            <Dialog.Close className="icon" aria-label="Close icon picker">
              <X size={15} />
            </Dialog.Close>
          </div>
          <Dialog.Description className="mt-2 text-muted">
            Choose an icon or emoji.
          </Dialog.Description>
          <div className="segment mt-4 mb-3 self-start" role="group" aria-label="Icon type">
            {(["Icons", "Emoji"] as const).map((item) => (
              <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>
                {item}
              </button>
            ))}
          </div>
          {tab === "Icons" ? (
            <>
              <div className="mb-1 text-[13px] text-muted">Color</div>
              <div className="-ml-1.5 flex flex-wrap" role="group" aria-label="Icon color">
                {Object.entries(colors).map(([label, hex]) => (
                  <button
                    key={hex}
                    title={label}
                    aria-label={label}
                    aria-pressed={color === hex}
                    onClick={() => setColor(hex)}
                    className="grid size-[30px] place-items-center rounded-full"
                  >
                    <span
                      style={{ backgroundColor: hex }}
                      className={
                        "size-4 rounded-full " +
                        (color === hex ? "outline outline-offset-[3px] outline-ink" : "")
                      }
                    />
                  </button>
                ))}
                <label
                  title={customColor ? "Custom color " + color : "Custom color"}
                  className="relative grid size-[30px] place-items-center rounded-full focus-within:outline-2 focus-within:outline-ember"
                >
                  <span
                    className={
                      "size-4 rounded-full " +
                      (customColor
                        ? "outline outline-offset-[3px] outline-ink"
                        : "bg-[conic-gradient(#f43f5e,#facc15,#4ade80,#22d3ee,#3b82f6,#d946ef,#f43f5e)]")
                    }
                    style={{ backgroundColor: customColor ? color : undefined }}
                  />
                  <input
                    type="color"
                    aria-label="Custom color"
                    className="absolute inset-0 m-0 size-full cursor-pointer p-0 opacity-0"
                    value={color}
                    onChange={(event) => setColor(event.target.value)}
                  />
                </label>
              </div>
              <div className="relative my-3">
                <Search size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
                <input
                  ref={input}
                  type="search"
                  className="h-9 w-full pl-9"
                  placeholder="Search all Lucide icons"
                  aria-label="Search all Lucide icons"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <IconResults
                key={query}
                query={query}
                selected={name}
                select={setName}
                color={color}
              />
            </>
          ) : (
            <>
              <div
                className="grid grid-cols-10 gap-y-1"
                role="group"
                aria-label="Emoji suggestions"
              >
                {emojiChoices.map((item) => (
                  <button
                    key={item}
                    className={tile + " text-lg"}
                    aria-pressed={value === item}
                    onClick={() => setEmoji(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <label className="mt-5 block text-[13px] text-muted">
                Or paste any emoji
                <input
                  ref={input}
                  className="h-9 text-sm text-ink"
                  placeholder="Paste an emoji"
                  value={emoji}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => setEmoji(event.target.value)}
                  aria-invalid={!!value && !valid}
                />
              </label>
              {value && !valid && (
                <p className="mt-2 text-xs text-danger" role="alert">
                  Enter a single emoji.
                </p>
              )}
            </>
          )}
          {failed && (
            <p role="alert" className="mt-2 text-danger">
              Could not save the icon. Try again.
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-6 py-4">
          <div
            className="mr-auto flex min-w-0 items-center gap-2 text-[13px] text-muted"
            aria-live="polite"
          >
            {draft.kind === "lucide" ? (
              <>
                <LucideMark name={name} size={19} color={color} />
                <span className="truncate">{name}</span>
              </>
            ) : (
              valid && <span className="text-lg">{value}</span>
            )}
          </div>
          <Dialog.Close className="secondary">Cancel</Dialog.Close>
          <button
            className="primary"
            disabled={saving || (tab === "Emoji" && !valid)}
            onClick={async () => {
              setSaving(true);
              if (await save(draft)) close();
              else {
                setSaving(false);
                setFailed(true);
              }
            }}
          >
            Save icon
          </button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

function IconResults({
  query,
  selected,
  select,
  color,
}: {
  query: string;
  selected: string;
  select: (name: string) => void;
  color: string;
}) {
  const matches = searchIcons(query);
  const [limit, setLimit] = useState(60);
  return (
    <div className="h-52 min-h-24 overflow-y-auto" role="group" aria-label="Lucide icons">
      <div className="grid grid-cols-10 gap-y-0.5">
        {matches.slice(0, limit).map((name) => (
          <button
            key={name}
            title={name}
            aria-label={name}
            className={tile}
            aria-pressed={name === selected}
            onClick={() => select(name)}
          >
            <LucideMark name={name} size={18} color={color} />
          </button>
        ))}
      </div>
      {!matches.length && (
        <p role="status" className="py-8 text-center text-muted">
          No icons found.
        </p>
      )}
      {matches.length > limit && (
        <button className="toolbar mt-1 w-full" onClick={() => setLimit(limit + 60)}>
          Show more icons
        </button>
      )}
    </div>
  );
}
