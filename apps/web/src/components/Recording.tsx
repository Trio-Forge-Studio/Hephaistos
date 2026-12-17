import { useState, type MouseEvent } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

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
  const [film, setFilm] = useState<Film>();
  const [open, setOpen] = useState(false);
  const play = (next: Film) => {
    setFilm(next);
    setOpen(true);
  };
  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[min(94vw,66rem,126svh)]">
        <DialogHeader>
          <DialogTitle>{film?.title}</DialogTitle>
        </DialogHeader>
        <DialogDescription className="sr-only">{film?.description}</DialogDescription>
        <video
          className="block aspect-1030/682 w-full focus-visible:-outline-offset-4"
          src={film?.src}
          aria-label={film?.title}
          controls
          autoPlay
          playsInline
        ></video>
      </DialogContent>
    </Dialog>
  );
  return { play, dialog };
}
