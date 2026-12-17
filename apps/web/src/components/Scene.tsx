import { cn } from "@/lib/utils";

import { Eyebrow } from "@/components/Eyebrow";

/** A full-screen section with its copy on the left over a picture. */
export const sceneClass = cn(
  "relative grid min-h-svh scroll-mt-[calc(-1*var(--bar))] items-center px-(--edge) pt-(--scene-top) pb-(--bar) [--scene-top:var(--bar)]",
  "compact:items-start compact:justify-items-start compact:pb-[48svh] compact:[--scene-top:calc(var(--bar)_+_2rem)]",
  "short:[--scene-top:calc(var(--bar)_+_1rem)]",
);

/** Fills a scene, behind its copy. Phones show the lower part of the picture under the copy. */
export const scenePictureClass =
  "absolute inset-0 size-full object-cover compact:top-auto compact:h-[55svh] compact:[mask-image:linear-gradient(transparent,black_32%)]";

export function SceneCopy({
  label,
  title,
  className,
  children,
}: {
  label: string;
  title: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("z-1 w-[min(41vw,38rem)] compact:w-full [&_p]:max-w-[24em]", className)}>
      <Eyebrow>{label}</Eyebrow>
      <h2 className="my-[1.4rem] compact:my-4 compact:max-w-[14em] compact:text-[length:clamp(2rem,8.5vw,4rem)]">
        {title}
      </h2>
      {children}
    </div>
  );
}
