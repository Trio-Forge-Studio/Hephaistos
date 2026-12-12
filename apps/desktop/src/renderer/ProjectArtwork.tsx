import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { ProjectArtwork as Artwork, type ProjectId } from "@hephaistos/contracts";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ImageOff, Pencil, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { updateAppearance, useAppearance } from "./appearance.ts";
import { imageTypes, projectImage } from "./artworkImage.ts";
import peaks from "./assets/art-peaks.svg";
import { SkyCastle } from "./assets/art-sky.tsx";
import { artworkAtom, updateArtworkAtom } from "./atoms.ts";
import { Toggle } from "./ProviderControls.tsx";
import "./artwork.css";

export const artworkNames = {
  none: "None",
  sky: "Sky castle",
  peaks: "Alpine lake",
  image: "My artwork",
};

function Scene({ artwork }: { artwork: Artwork }) {
  if (artwork.kind === "image")
    return <img alt="" className="imported-artwork" src={artwork.image} />;
  if (artwork.kind === "sky") return <SkyCastle />;
  if (artwork.kind === "peaks") return <img alt="" src={peaks} />;
  return <ImageOff size={24} strokeWidth={1.4} aria-hidden />;
}

export function ProjectArtwork({
  projectId,
  onEdit,
}: {
  projectId: ProjectId;
  onEdit?: () => void;
}) {
  const { art } = useAppearance();
  const result = useAtomValue(artworkAtom(projectId));
  if (!art || !AsyncResult.isSuccess(result) || result.value.kind === "none") return null;
  return (
    <div className="project-artwork">
      {onEdit ? (
        <button aria-label="Edit project artwork" title="Edit project artwork" onClick={onEdit}>
          <Scene artwork={result.value} />
          <span>
            <Pencil size={13} /> Edit artwork
          </span>
        </button>
      ) : (
        <Scene artwork={result.value} />
      )}
    </div>
  );
}

export function ArtworkPicker({ projectId }: { projectId: ProjectId }) {
  const { art } = useAppearance();
  const source = artworkAtom(projectId);
  const result = useAtomValue(source);
  const refresh = useAtomRefresh(source);
  const update = useAtomSet(updateArtworkAtom(projectId), { mode: "promiseExit" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  if (AsyncResult.isFailure(result))
    return (
      <p className="pref-line text-danger" role="alert">
        Could not load sidebar artwork.
        <button className="secondary" onClick={refresh}>
          Retry
        </button>
      </p>
    );
  if (!AsyncResult.isSuccess(result))
    return <p className="pref-line text-muted">Loading artwork…</p>;

  const { kind, image } = result.value;
  const choices: Artwork[] = [
    { kind: "none", image },
    { kind: "sky", image },
    { kind: "peaks", image },
  ];
  if (image) choices.push({ kind: "image", image });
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
            })
          : choice;
      const saved = await update(artwork);
      if (Exit.isFailure(saved)) setError("Could not save sidebar artwork. Try again.");
      else refresh();
    } catch {
      setError("Could not import that image. Choose a valid PNG, JPEG or WebP up to 5 MB.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-label="Sidebar artwork">
      <div className="mx-4 mt-7 mb-3 flex items-center justify-between gap-2">
        <h3 className="text-base">Sidebar artwork</h3>
        <button className="secondary" disabled={busy} onClick={() => file.current?.click()}>
          <Upload size={15} /> Import image
        </button>
        <input
          hidden
          ref={file}
          type="file"
          aria-label="Import sidebar artwork"
          accept={imageTypes.join(",")}
          onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (picked) void save(picked);
          }}
        />
      </div>
      <div className="artwork-choices">
        {choices.map((choice) => (
          <button
            key={choice.kind}
            aria-pressed={kind === choice.kind}
            disabled={busy}
            onClick={() => {
              if (kind !== choice.kind) void save(choice);
            }}
          >
            <span>
              <Scene artwork={choice} />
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
      <p className="mx-4 mt-3 mb-5 text-[13px] text-muted">
        {!art
          ? "Artwork is hidden for all projects. You can still change this project’s image."
          : kind === "none"
            ? "No artwork will appear in this project."
            : "The image fades into the sidebar below your threads."}
      </p>
      <div className="pref-line rounded-xl border border-line bg-panel/40">
        <div>
          <strong>Show sidebar artwork</strong>
          <p>Applies to all projects with an image.</p>
        </div>
        <Toggle
          label="Show sidebar artwork"
          checked={art}
          set={(enabled) => updateAppearance({ art: enabled })}
        />
      </div>
    </section>
  );
}
