import { useState, type MouseEvent } from "react";

import type { RecordingDialog } from "@/components/RecordingDialog";

export type Film = { title: string; src: string; description: string };

/** A poster that plays its app recording in a dialog, or opens the file in a new tab. */
export function Recording({
  film,
  poster,
  length,
  onPlay,
}: {
  film: Film;
  poster: { src: string; width: number; height: number };
  length: string;
  onPlay: (film: Film) => void;
}) {
  const play = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onPlay(film);
  };
  return (
    <a
      className="relative isolate mt-auto block overflow-hidden rounded-lg border hover:border-primary motion-safe:transition-colors"
      href={film.src}
      onClick={play}
    >
      <span className="sr-only">{film.title}. </span>
      <img src={poster.src} loading="lazy" alt="" width={poster.width} height={poster.height} />
      <span className="flex items-center justify-center gap-[0.65em] bg-secondary p-4 font-mono text-[0.82rem] leading-[normal] font-medium before:border-y-[0.45em] before:border-l-[0.75em] before:border-y-transparent before:border-l-primary before:content-['']">
        App recording · {length}
      </span>
    </a>
  );
}

/** One dialog for every recording on the page. */
export function useRecordingDialog() {
  const [player, setPlayer] = useState<{ film: Film; Dialog: typeof RecordingDialog }>();
  const [open, setOpen] = useState(false);
  const play = async (film: Film) => {
    try {
      const { RecordingDialog } = await import("@/components/RecordingDialog");
      setPlayer({ film, Dialog: RecordingDialog });
      setOpen(true);
    } catch {
      window.location.assign(film.src);
    }
  };
  const dialog = player && <player.Dialog film={player.film} open={open} onOpenChange={setOpen} />;
  return { play, dialog };
}
