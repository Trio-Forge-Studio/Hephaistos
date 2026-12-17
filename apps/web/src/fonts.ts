import display from "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-standard-normal.woff2?url";
import sans from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import mono from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff2?url";

/**
 * Preloads start the fonts with the stylesheet instead of after it, so the first paint has them.
 * They must be the files that `styles.css` names, or the browser downloads each font twice.
 */
const preload = (href: string) =>
  ({ rel: "preload", href, as: "font", type: "font/woff2", crossOrigin: "anonymous" }) as const;

export const textFonts = [preload(sans), preload(display)];
export const monoFont = preload(mono);
