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
  reset(id: string): void;
}

declare const turnstile: Widget;
let script: Promise<Widget> | undefined;
function loadScript() {
  return (script ??= new Promise<Widget>((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    tag.addEventListener("load", () => resolve(turnstile));
    tag.addEventListener("error", reject);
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

export type Challenge = { token: string; reset: () => void };

export function Turnstile({
  onSuccess,
  onError,
}: {
  onSuccess: (challenge: Challenge) => void;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const success = useEffectEvent(onSuccess);
  const error = useEffectEvent(onError);
  useEffect(() => {
    let disposed = false;
    let remove: (() => void) | undefined;
    const expired = () => error("The security check expired. Please try again.");
    void Promise.all([loadScript(), siteKey()])
      .then(([widget, sitekey]) => {
        const element = container.current;
        if (disposed || !element) return;
        const id = widget.render(element, {
          sitekey,
          theme: "dark",
          appearance: "interaction-only",
          size: element.clientWidth < 300 ? "compact" : "flexible",
          callback: (token) => success({ token, reset: () => widget.reset(id) }),
          "expired-callback": expired,
          "timeout-callback": expired,
          "error-callback": () => error("The security check failed. Please try again."),
        });
        remove = () => widget.remove(id);
      })
      .catch(() => {
        if (!disposed) error("Could not load the security check. Refresh the page to try again.");
      });
    return () => {
      disposed = true;
      remove?.();
    };
  }, []);
  return <div className="min-w-0" ref={container} />;
}
