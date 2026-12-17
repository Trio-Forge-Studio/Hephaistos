import { useMessages } from "../i18n/runtime.ts";
import type { AssetSample } from "@rofoundry/contracts";
import { Box, LoaderCircle, Minus, Plus, RotateCcw, Rotate3D } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { mountModel } from "./modelScene.ts";
import type { AssetsApi } from "./useAssets.ts";
import "./model.css";

const loadScene = () => import("./modelScene.ts");

type Viewer = Awaited<ReturnType<typeof mountModel>>;

export function ModelPreview({ sample, file }: { sample: AssetSample; file: AssetsApi["file"] }) {
  const t = useMessages();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [viewer, setViewer] = useState<Viewer>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const orbit = viewer?.orbit;

  useEffect(() => {
    const target = canvas.current;
    if (!target) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    function fail() {
      if (signal.aborted) return;
      controller.abort();
      setViewer(undefined);
      setFailed(true);
    }
    target.addEventListener("webglcontextlost", fail, { signal });
    async function load(element: HTMLCanvasElement) {
      try {
        const [scene, asset] = await Promise.all([loadScene(), file(sample.id)]);
        if (signal.aborted) return;
        const result = await scene.mountModel(element, asset, sample.generator, signal);
        if (!signal.aborted) setViewer(result);
      } catch {
        fail();
      }
    }
    const timer = window.setTimeout(() => void load(target), retry ? 0 : 100);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sample.id, sample.generator, file, retry]);

  return (
    <section className="model-view" aria-label={t.assets.modelPreview}>
      <canvas
        key={retry}
        ref={canvas}
        aria-label={t.assets.rotateKeys(sample.name)}
        tabIndex={viewer ? 0 : -1}
        onKeyDown={(event) => {
          if (!orbit || event.ctrlKey || event.metaKey || event.altKey) return;
          const angle = Math.PI / 12;
          switch (event.key) {
            case "ArrowLeft":
              orbit.rotateLeft(angle);
              break;
            case "ArrowRight":
              orbit.rotateLeft(-angle);
              break;
            case "ArrowUp":
              orbit.rotateUp(angle);
              break;
            case "ArrowDown":
              orbit.rotateUp(-angle);
              break;
            case "+":
            case "=":
              orbit.dollyIn(0.8);
              break;
            case "-":
              orbit.dollyOut(0.8);
              break;
            case "Home":
              orbit.reset();
              break;
            default:
              return;
          }
          event.preventDefault();
        }}
      />
      {viewer ? (
        <>
          <div className="model-info">
            <Box size={14} />
            {t.assets.triangles(viewer.triangles, t.tag)}
          </div>
          <div className="model-controls" role="group" aria-label={t.assets.camera}>
            <button
              type="button"
              aria-label={t.assets.zoomOut}
              title={t.assets.zoomOutKey}
              onClick={() => viewer.orbit.dollyOut(0.8)}
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              aria-label={t.assets.zoomIn}
              title={t.assets.zoomInKey}
              onClick={() => viewer.orbit.dollyIn(0.8)}
            >
              <Plus size={15} />
            </button>
            <button
              type="button"
              aria-label={t.assets.reset}
              title={t.assets.resetKey}
              onClick={() => viewer.orbit.reset()}
            >
              <RotateCcw size={14} />
            </button>
          </div>
          <div className="model-guide">
            <Rotate3D size={15} />
            {t.assets.rotate}
          </div>
        </>
      ) : (
        <>
          {sample.preview && <img src={sample.preview} alt={sample.name} draggable={false} />}
          <div className="model-status" role="status">
            {failed ? (
              <>
                {sample.preview ? t.assets.staticOnly : t.assets.unavailable}
                <button
                  type="button"
                  onClick={() => {
                    setFailed(false);
                    setRetry(retry + 1);
                  }}
                >
                  {t.assets.retry}
                </button>
              </>
            ) : (
              <>
                <LoaderCircle size={14} className="animate-spin" />
                {t.assets.loadingModel}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
