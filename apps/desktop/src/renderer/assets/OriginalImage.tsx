import type { AssetSample } from "@hephaistos/contracts";
import { useEffect, useState } from "react";
import type { AssetsApi } from "./useAssets.ts";

export function OriginalImage({ sample, file }: { sample: AssetSample; file: AssetsApi["file"] }) {
  const [source, setSource] = useState(sample.preview);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void file(sample.id).then(
        (result) => {
          if (active) setSource("data:image/png;base64," + result.data);
        },
        (cause) => {
          if (active)
            setError(cause instanceof Error ? cause.message : "Could not load the original image.");
        },
      );
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [sample.id, file]);
  if (error)
    return (
      <p role="alert" className="p-3 text-danger">
        {error}
      </p>
    );
  return (
    <img
      alt={sample.name}
      src={source}
      draggable={false}
      onError={() => setError("Could not display this image.")}
    />
  );
}
