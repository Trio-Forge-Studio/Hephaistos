import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { ProjectArtwork as Artwork, type ProjectId } from "@hephaistos/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ImageOff, Pencil, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { imageTypes, projectImage } from "./artworkImage.ts";
import peaks from "./assets/art-peaks.svg";
import { SkyCastle } from "./assets/art-sky.tsx";
import { artworkAtom, updateArtworkAtom } from "./atoms.ts";
import { Toggle } from "./ProviderControls.tsx";

const artworkNames = {
  none: "None",
  sky: "Sky castle",
  peaks: "Alpine lake",
  image: "My artwork",
};

function Scene({ artwork, preview = false }: { artwork: Artwork; preview?: boolean }) {
  const frame = preview
    ? "absolute inset-0 size-full object-cover object-bottom"
    : "block aspect-[240/184] max-h-full min-h-0 w-full object-cover object-bottom";
  if (artwork.kind === "image")
    return (
      <img alt="" className={preview ? frame : frame + " mask-t-from-62%"} src={artwork.image} />
    );
  if (artwork.kind === "sky") return <SkyCastle className={frame} />;
  if (artwork.kind === "peaks") return <img alt="" className={"art-peaks " + frame} src={peaks} />;
  return <ImageOff size={24} strokeWidth={1.4} aria-hidden />;
}

export function ProjectArtwork({
  projectId,
  onEdit,
}: {
  projectId: ProjectId;
  onEdit: () => void;
}) {
  const result = useAtomValue(artworkAtom(projectId));
  if (!AsyncResult.isSuccess(result) || result.value.hidden || result.value.kind === "none")
    return null;
  return (
    <div className="history-art flex min-h-0 items-end overflow-hidden">
      <button
        className="group relative flex max-h-full w-full justify-center -outline-offset-2"
        aria-label="Edit project artwork"
        title="Edit project artwork"
        onClick={onEdit}
      >
        <Scene artwork={result.value} />
        <span className="absolute bottom-2 inline-flex items-center gap-1.5 rounded-md bg-black/85 px-2.5 py-1 text-[11px] text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity">
          <Pencil size={13} /> Edit artwork
        </span>
      </button>
    </div>
  );
}

export function ArtworkPicker({ projectId }: { projectId: ProjectId }) {
  const source = artworkAtom(projectId);
  const result = useAtomValue(source);
  const refresh = useAtomRefresh(source);
  const update = useAtomSet(updateArtworkAtom(projectId), { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  if (AsyncResult.isFailure(result))
    return (
      <p className="pref-line text-danger" role="alert">
        Could not load thread history artwork.
        <button className="secondary" onClick={refresh}>
          Retry
        </button>
      </p>
    );
  if (!AsyncResult.isSuccess(result))
    return <p className="pref-line text-muted">Loading artwork…</p>;

  const { kind, image, hidden } = result.value;
  if (kind === "none" && !choosing)
    return (
      <div className="pref-line mt-3 rounded-xl border border-line bg-panel/40">
        <strong>Thread history artwork</strong>
        <button className="secondary" onClick={() => setChoosing(true)}>
          Choose artwork
        </button>
      </div>
    );
  const choices: Artwork[] = [
    { kind: "none", image, hidden: false },
    { kind: "sky", image, hidden: false },
    { kind: "peaks", image, hidden: false },
  ];
  if (image) choices.push({ kind: "image", image, hidden: false });
  const busy = saving || result.waiting;

  const save = async (choice: Artwork | File) => {
    setError("");
    setSaving(true);
    try {
      const artwork =
        choice instanceof File
          ? Schema.decodeSync(Artwork)({
              kind: "image",
              image: await projectImage(choice, "artwork"),
              hidden: false,
            })
          : choice;
      const saved = await update(artwork);
      if (Exit.isFailure(saved)) setError("Could not save thread history artwork. Try again.");
      else {
        if (artwork.kind === "none") setChoosing(false);
        refresh();
      }
    } catch {
      setError("Could not import that image. Choose a valid PNG, JPEG or WebP up to 5 MB.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="Thread history artwork">
      <div className="mx-4 mt-7 mb-3 flex items-center justify-between gap-2">
        <h3 className="text-base">Thread history artwork</h3>
        <button className="secondary" disabled={busy} onClick={() => file.current?.click()}>
          <Upload size={15} /> Import image
        </button>
        <input
          hidden
          ref={file}
          type="file"
          aria-label="Import thread history artwork"
          accept={imageTypes.join(",")}
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (picked) void save(picked);
          }}
        />
      </div>
      <div
        className={
          image ? "grid grid-cols-2 gap-2.5 @min-[490px]:grid-cols-4" : "grid grid-cols-3 gap-2.5"
        }
      >
        {choices.map((choice) => (
          <button
            key={choice.kind}
            className="grid gap-2 rounded-[10px] bg-panel/70 p-2 text-[0.8125rem] font-medium text-muted inset-ring inset-ring-line hover:bg-raised hover:text-raised-ink aria-pressed:text-ink aria-pressed:inset-ring-2 aria-pressed:inset-ring-ember"
            aria-pressed={kind === choice.kind}
            disabled={busy}
            onClick={() => {
              if (kind !== choice.kind || hidden) void save(choice);
              else if (kind === "none") setChoosing(false);
            }}
          >
            <span className="relative grid aspect-[240/184] w-full place-items-center overflow-hidden rounded-md bg-sidebar text-sidebar-muted inset-ring inset-ring-sidebar-line">
              <Scene artwork={choice} preview />
            </span>
            {artworkNames[choice.kind]}
          </button>
        ))}
      </div>
      {error && (
        <p className="mx-4 mt-3 text-danger" role="alert">
          {error}
        </p>
      )}
      {kind !== "none" && (
        <div className="pref-line mt-3 rounded-xl border border-line bg-panel/40">
          <strong>Show thread history artwork</strong>
          <Toggle
            label="Show thread history artwork"
            checked={!hidden}
            disabled={busy}
            set={(visible) => void save({ ...result.value, hidden: !visible })}
          />
        </div>
      )}
    </section>
  );
}
