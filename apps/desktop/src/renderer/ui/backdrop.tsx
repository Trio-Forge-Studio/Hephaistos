import { Dialog } from "@base-ui/react/dialog";
import { useLayoutEffect } from "react";

let openDialogs = 0;
function dimCaption() {
  if (++openDialogs === 1) void window.hephaistos.dimCaption(true);
  return () => {
    if (--openDialogs === 0) void window.hephaistos.dimCaption(false);
  };
}

export function Backdrop() {
  useLayoutEffect(dimCaption, []);
  return <Dialog.Backdrop className="fixed inset-0 bg-black/60 backdrop-blur-xs" />;
}
