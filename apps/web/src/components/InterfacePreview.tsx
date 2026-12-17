import { useState } from "react";

import { Hud, hudScreenClass } from "@/components/Hud";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

const DEVICES = ["Desktop", "Tablet", "Phone"] as const;
type Device = (typeof DEVICES)[number];

// Tablets and phones get a bezel.
const bezel =
  "border-[clamp(4px,1cqw,8px)] border-[#101011] shadow-[0_0_0_1px_#888582,0_0_0_3px_#393839]";

const SCREEN: Record<Device, string> = {
  Desktop: "h-[max(17rem,49cqw)]",
  Tablet: cn(
    bezel,
    "mb-4 aspect-4/3 h-[max(16rem,49cqw_-_1rem)] max-h-[67.5cqw] max-w-[90%] rounded-[1.25rem]",
  ),
  Phone: cn(
    bezel,
    "mb-[5%] aspect-[19.5/9] h-auto w-[90%] rounded-[6.5cqw] [--hud-left:7%]",
    // The camera hole.
    "after:absolute after:top-[34%] after:left-[1.4%] after:h-[32%] after:w-[4.2%] after:rounded-full after:bg-[radial-gradient(circle_at_50%_83%,#242739,#090a12_6%,black_9%)] after:content-['']",
  ),
};

// The racing game's own lettering.
const arcade =
  "absolute font-display text-[length:max(0.8rem,3cqw)]/none font-extrabold italic [text-shadow:0.06em_0.1em_#11162c]";

/** A kart racer's interface on three screens, with a note pinned to its Boost button. */
export function InterfacePreview({ className }: { className?: string }) {
  const [device, setDevice] = useState<Device>("Desktop");
  const [note, setNote] = useState(false);
  const phone = device === "Phone";
  const edge = phone ? "right-[7%]" : "right-[4%]";

  return (
    <div
      role="group"
      aria-label="Racing interface preview"
      className={cn("@container min-w-0", className)}
    >
      <ToggleGroup
        variant="segment"
        aria-label="Screen"
        className="mx-auto pb-4"
        value={[device]}
        onValueChange={([next]) => {
          const picked = DEVICES.find((name) => name === next);
          if (picked) setDevice(picked);
        }}
      >
        {DEVICES.map((name) => (
          <ToggleGroupItem key={name} value={name}>
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div
        data-device={device}
        className={cn(
          hudScreenClass,
          "isolate m-auto overflow-hidden font-display text-base/none font-extrabold",
          SCREEN[device],
        )}
      >
        <img
          className="absolute inset-0 -z-1 size-full object-cover"
          src="/demo/kart.webp"
          srcSet="/demo/kart-800.webp 800w, /demo/kart-1280.webp 1280w, /demo/kart.webp 1672w"
          sizes="auto, 100vw"
          loading="lazy"
          alt="A blocky kart racer on a tropical track."
        />
        <Hud />
        <span
          className={cn(
            arcade,
            "top-[calc(var(--hud-height)_+_2*var(--hud-inset))] left-(--hud-left) -skew-x-8 border-l-[0.3em] border-[#ffc943] bg-[#101933dc] px-[0.65em] py-[0.4em]",
          )}
        >
          LAP &nbsp;2 / 3
        </span>
        <span
          className={cn(
            arcade,
            edge,
            "top-[5%] rounded-md bg-[#101933dc] px-[0.3em] py-[0.15em] text-[length:max(1.35rem,6cqw)] text-[#ffde4f]",
          )}
        >
          3<small className="text-[0.55em]">rd</small>
        </span>
        <button
          type="button"
          className={cn(
            arcade,
            edge,
            "bottom-[7%] min-h-9 cursor-pointer touch-manipulation rounded-[2em] border-[0.14em] border-white bg-[#036be6] px-[1em] py-[0.48em] uppercase shadow-[0_0.17em_#152148] hover:bg-[#0241a8] aria-expanded:bg-[#0241a8]",
          )}
          aria-expanded={note}
          aria-controls="note"
          onClick={() => setNote(!note)}
        >
          Boost
        </button>
        <p
          id="note"
          hidden={!note}
          className={cn(
            edge,
            "absolute bottom-[calc(7%_+_max(48px,8cqw))] rounded-[0.6rem] border-2 border-primary bg-background font-sans text-[0.85rem]/[1.35] font-semibold text-foreground",
            "after:absolute after:top-full after:right-[18%] after:border-[0.55rem] after:border-transparent after:border-t-primary after:content-['']",
            phone
              ? "w-[min(12rem,52%)] p-[0.35rem] text-[length:clamp(0.75rem,3cqw,0.85rem)]"
              : "w-[min(13rem,92%)] p-[0.65rem]",
          )}
        >
          Make this bigger so it’s easier to tap.
        </p>
      </div>
    </div>
  );
}
