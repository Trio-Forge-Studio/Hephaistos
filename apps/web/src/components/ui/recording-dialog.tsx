import type { Film } from "@/components/Recording";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function RecordingDialog({
  film,
  open,
  onOpenChange,
}: {
  film: Film;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(94vw,66rem,126svh)]">
        <DialogHeader>
          <DialogTitle>{film.title}</DialogTitle>
        </DialogHeader>
        <video
          className="block aspect-1030/682 w-full"
          src={film.src}
          controls
          autoPlay
          playsInline
        ></video>
      </DialogContent>
    </Dialog>
  );
}
