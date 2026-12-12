import { Dialog } from "@base-ui/react/dialog";
import { useLayoutEffect } from "react";

import { dimCaption } from "../appearance.ts";

export function Backdrop() {
  useLayoutEffect(dimCaption, []);
  return <Dialog.Backdrop className="fixed inset-0 bg-black/60 backdrop-blur-xs" />;
}
