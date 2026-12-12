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
import "./artwork.css";

const artworkNames = {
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
  const result = useAtomValue(artworkAtom(projectId));
  if (!AsyncResult.isSuccess(result) || result.value.hidden || result.value.kind === "none")
    return null;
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

  const { kind, image, hidden } = result.value;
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
              if (kind !== choice.kind || hidden) void save(choice);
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
      {kind !== "none" && (
        <div className="pref-line mt-3 rounded-xl border border-line bg-panel/40">
          <div>
            <strong>Show sidebar artwork</strong>
            <p>Turning this off keeps the selected image for this project.</p>
          </div>
          <Toggle
            label="Show sidebar artwork"
            checked={!hidden}
            disabled={busy}
            set={(visible) => void save({ ...result.value, hidden: !visible })}
          />
        </div>
      )}
    </section>
  );
}
