import { useEffect, useEffectEvent, useRef } from "react";

import { cloudOrigin } from "@/auth";

interface Widget {
  render(
    element: HTMLElement,
    options: {
      sitekey: string;
      theme: "dark";
      appearance: "interaction-only";
      size: "flexible" | "compact";
      callback: (token: string) => void;
      "error-callback": () => void;
      "expired-callback": () => void;
      "timeout-callback": () => void;
    },
  ): string;
  remove(id: string): void;
}

declare const turnstile: Widget;
let script: Promise<Widget> | undefined;
function loadScript() {
  return (script ??= new Promise<Widget>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    tag.addEventListener("load", () => resolve(turnstile));
    tag.addEventListener("error", () => {
      script = undefined;
      tag.remove();
      reject(new Error("Cannot load Turnstile"));
    });
    document.head.append(tag);
  }));
}

async function siteKey() {
  const response = await fetch(cloudOrigin + "/v1/config");
  if (!response.ok) throw new Error("Cannot load site config");
  const { turnstileSiteKey } = await response.json();
  if (typeof turnstileSiteKey !== "string" || !turnstileSiteKey)
    throw new Error("Missing site key");
  return turnstileSiteKey;
}

export function Turnstile({
  active,
  onSuccess,
  onError,
}: {
  active: boolean;
  onSuccess: (token: string) => void;
  onError: (reason: "expired" | "failed" | "unavailable") => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const success = useEffectEvent(onSuccess);
  const error = useEffectEvent(onError);
  useEffect(() => {
    if (!active) return undefined;
    let disposed = false;
    let remove: (() => void) | undefined;
    const expired = () => {
      if (!disposed) error("expired");
    };
    void Promise.all([loadScript(), siteKey()])
      .then(([widget, sitekey]) => {
        const element = container.current;
        if (disposed || !element) return;
        const id = widget.render(element, {
          sitekey,
          theme: "dark",
          appearance: "interaction-only",
          size: element.clientWidth < 300 ? "compact" : "flexible",
          callback: (token) => {
            if (!disposed) success(token);
          },
          "expired-callback": expired,
          "timeout-callback": expired,
          "error-callback": () => {
            if (!disposed) error("failed");
          },
        });
        remove = () => widget.remove(id);
      })
      .catch(() => {
        if (!disposed) error("unavailable");
      });
    return () => {
      disposed = true;
      remove?.();
    };
  }, [active]);
  return <div className="min-w-0" ref={container} />;
}
