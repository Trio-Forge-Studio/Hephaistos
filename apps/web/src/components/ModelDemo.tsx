import { useForm, useSelector } from "@tanstack/react-form";
import {
  Bookmark,
  BookmarkCheck,
  Box,
  ChevronDown,
  Image,
  LoaderCircle,
  Minus,
  Monitor,
  Music2,
  PanelRight,
  Plus,
  Rotate3D,
  RotateCcw,
  Shapes,
  Sparkles,
  Waves,
} from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { assets as t } from "../../../desktop/src/renderer/i18n/en/assets.ts";
import { locales } from "../../../desktop/src/renderer/i18n/locales.ts";
import { crystalCluster, drawCrystal, homeCamera, type Camera } from "@/components/crystal";
import { cn } from "@/lib/utils";

const tag = locales.en.tag;
const NAME = "Crystal cluster";
const PROMPT = "Purple crystal cluster on a rock base";
const GENERATE_MS = 1400;

const KINDS = [
  { Icon: Monitor, label: t.kinds.thumbnail },
  { Icon: Shapes, label: t.kinds.icon },
  { Icon: Image, label: t.kinds.image },
  { Icon: Box, label: "3D", current: true },
  { Icon: Waves, label: t.kinds.sound },
  { Icon: Music2, label: t.kinds.music },
];

const clampPitch = (pitch: number) => Math.min(1.35, Math.max(0.04, pitch));
const clampZoom = (zoom: number) => Math.min(3, Math.max(0.5, zoom));

/** The 3D model preview: drag or use the arrow keys to turn the model. */
function ModelView({ seed, busy }: { seed: number; busy: boolean }) {
  const [camera, setCamera] = useState<Camera>(homeCamera);
  const drag = useRef<{ x: number; y: number; camera: Camera } | null>(null);
  const model = useMemo(() => crystalCluster(seed), [seed]);
  const { polygons, grid, shadow } = drawCrystal(model.faces, camera);

  const turn = (yaw: number, pitch: number) =>
    setCamera((old) => ({ ...old, yaw: old.yaw + yaw, pitch: clampPitch(old.pitch + pitch) }));
  const zoom = (factor: number) =>
    setCamera((old) => ({ ...old, zoom: clampZoom(old.zoom * factor) }));

  const keys = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const angle = Math.PI / 12;
    const actions: Record<string, () => void> = {
      ArrowLeft: () => turn(angle, 0),
      ArrowRight: () => turn(-angle, 0),
      ArrowUp: () => turn(0, angle),
      ArrowDown: () => turn(0, -angle),
      "+": () => zoom(1.25),
      "=": () => zoom(1.25),
      "-": () => zoom(0.8),
      Home: () => setCamera(homeCamera),
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };
  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, camera };
  };
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const from = drag.current;
    if (!from || !event.isPrimary) return;
    setCamera({
      ...from.camera,
      yaw: from.camera.yaw - (event.clientX - from.x) * 0.011,
      pitch: clampPitch(from.camera.pitch + (event.clientY - from.y) * 0.011),
    });
  };
  const stop = () => {
    drag.current = null;
  };

  return (
    <section className="model-view" aria-label={t.modelPreview}>
      <svg
        role="img"
        aria-label={t.rotateKeys(NAME)}
        tabIndex={0}
        viewBox="-2.6 -1.55 5.2 3.1"
        overflow="visible"
        className={cn(
          "cursor-grab touch-pan-y select-none active:cursor-grabbing motion-safe:transition-opacity",
          busy && "opacity-30",
        )}
        onKeyDown={keys}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <defs>
          <radialGradient id="crystal-shadow">
            <stop offset="0" stopColor="#000" stopOpacity="0.5" />
            <stop offset="1" stopColor="#000" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={grid} stroke="#8294b0" strokeOpacity="0.1" vectorEffect="non-scaling-stroke" />
        <path d={shadow} fill="url(#crystal-shadow)" />
        {polygons.map(({ id, d, fill }) => (
          <path key={id} d={d} fill={fill} stroke={fill} strokeWidth="0.006" />
        ))}
      </svg>
      <div className="model-info">
        <Box size={14} />
        {t.triangles(model.triangles, tag)}
      </div>
      <div className="model-controls" role="group" aria-label={t.camera}>
        <button type="button" aria-label={t.zoomOut} title={t.zoomOutKey} onClick={() => zoom(0.8)}>
          <Minus size={15} />
        </button>
        <button type="button" aria-label={t.zoomIn} title={t.zoomInKey} onClick={() => zoom(1.25)}>
          <Plus size={15} />
        </button>
        <button
          type="button"
          aria-label={t.reset}
          title={t.resetKey}
          onClick={() => setCamera(homeCamera)}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      {busy ? (
        <div className="model-status" role="status">
          <LoaderCircle size={14} className="animate-spin" />
          {t.generatingVariations}
        </div>
      ) : (
        <div className="model-guide">
          <Rotate3D size={15} />
          Drag to rotate
        </div>
      )}
    </section>
  );
}

/** The hub's Assets view, making a 3D model with Blender. */
export function ModelDemo({ className }: { className?: string }) {
  const [batch, setBatch] = useState(1);
  const form = useForm({
    defaultValues: { prompt: PROMPT },
    onSubmit: async () => {
      await new Promise((resolve) => setTimeout(resolve, GENERATE_MS));
      setBatch((old) => old + 1);
    },
  });
  const busy = useSelector(form.store, (state) => state.isSubmitting);
  const [kept, setKept] = useState<ReadonlySet<number>>(new Set());
  const isKept = kept.has(batch);

  const keep = () => {
    const next = new Set(kept);
    if (isKept) next.delete(batch);
    else next.add(batch);
    setKept(next);
  };

  return (
    <div
      role="group"
      aria-label="Rofoundry 3D model demo"
      className={cn(
        "desktop-app creator model-demo overflow-hidden rounded-lg border border-[#ffffff26] text-left",
        className,
      )}
      data-kind="model"
    >
      <div className="creator-typebar" aria-hidden="true">
        <div className="creator-types">
          {KINDS.map(({ Icon, label, current }) => (
            <span key={label} className="creator-button" aria-pressed={current ?? false}>
              <Icon size={15} />
              {label}
            </span>
          ))}
        </div>
      </div>
      <div className="creator-stage">
        <div className="creator-stagebar">
          <strong className="creator-clip font-semibold">
            {t.batch(batch.toLocaleString(tag))}
          </strong>
          <span className="creator-subtle">· {t.variations(1, tag)}</span>
          <div className="creator-grow" />
          <span className="creator-button creator-kept-toggle">
            <PanelRight size={15} /> {t.kept} <span className="creator-count">{kept.size}</span>
          </span>
        </div>
        <div className="creator-frame" data-single="true">
          <ModelView key={batch} seed={batch} busy={busy} />
        </div>
        <div className="creator-caption">
          <span className="creator-subtle">1 / 1</span>
          <strong className="creator-clip">{NAME}</strong>
          <span className="creator-subtle">FBX</span>
          <button
            type="button"
            className="creator-button creator-keep"
            aria-pressed={isKept}
            aria-label={t.keepNamed(NAME)}
            title={isKept ? t.removeKeptKey : t.keepKey}
            disabled={busy}
            onClick={keep}
          >
            {isKept ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
            {isKept ? t.selected : t.keep}
          </button>
        </div>
        <form
          className="creator-prompt"
          onSubmit={(event) => {
            event.preventDefault();
            if (!form.state.isSubmitting) void form.handleSubmit();
          }}
        >
          <div className="creator-prompt-label">
            <strong>{t.promptFor(t.kinds.model)}</strong>
            <span>FBX</span>
          </div>
          <form.Field name="prompt">
            {(field) => (
              <textarea
                name={field.name}
                aria-label={t.generationPrompt}
                value={field.state.value}
                rows={1}
                readOnly
              />
            )}
          </form.Field>
          <div className="creator-prompttools">
            <div className="creator-grow" />
            <span className="creator-button creator-select">
              {t.blenderPresets} <ChevronDown size={14} />
            </span>
            <span className="creator-button creator-select">
              {t.results(1)} <ChevronDown size={14} />
            </span>
            <button type="submit" className="creator-primary" disabled={busy}>
              {busy ? <LoaderCircle className="animate-spin" size={15} /> : <Sparkles size={15} />}
              {busy ? t.generating : t.generate}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
