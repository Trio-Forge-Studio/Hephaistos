import { SceneCopy, sceneClass, scenePictureClass } from "@/components/Scene";
import { cn } from "@/lib/utils";

export function Publish() {
  return (
    <section
      id="publish"
      className={cn(
        sceneClass,
        "min-h-[max(84svh,44vw)] justify-items-end overflow-clip bg-background",
        "after:absolute after:inset-0 after:-scale-x-100 after:scrim after:content-[''] compact:after:content-none",
      )}
    >
      <img
        className={cn(
          scenePictureClass,
          "origin-[24%_72%] object-[24%_72%] compact:object-[18%_72%] scrolly:animate-settle",
        )}
        src="/beacon.webp"
        loading="lazy"
        alt=""
      />
      <SceneCopy
        label="Publishing"
        title={
          <>
            You decide <span className="block text-primary">what goes live.</span>
          </>
        }
      >
        <p>
          Try the update in a separate Roblox place first. When you’re happy with it, approve that
          same version for your players. Your project stays on your PC.
        </p>
      </SceneCopy>
    </section>
  );
}
