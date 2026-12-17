import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";

import { ComposerDemo } from "@/components/ComposerDemo";
import { Eyebrow } from "@/components/Eyebrow";
import { SceneCopy, sceneClass, scenePictureClass } from "@/components/Scene";
import { buttonVariants } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

/*
 * The opening and the request share one grid. Without scroll timelines the stage's pictures
 * sit in the grid behind each section. With them the stage sticks to the screen: the camera
 * descends into the foundry, molten metal pours across it and reveals the crossing, and the
 * request comes in over the bridge.
 */
export function Story() {
  return (
    <div className="isolate grid grid-cols-[minmax(0,1fr)] scrolly:timeline-journey">
      <div
        data-slot="stage"
        aria-hidden="true"
        className={cn(
          "contents",
          "scrolly:sticky scrolly:top-0 scrolly:block scrolly:h-svh scrolly:self-start scrolly:overflow-clip scrolly:[grid-area:1/1/3/2]",
          "scrolly:after:absolute scrolly:after:inset-0 scrolly:after:animate-pour scrolly:after:bg-[image-set(url(/flow.avif)_type('image/avif'),url(/flow.webp)_type('image/webp'))] scrolly:after:bg-size-[100%_100%] scrolly:after:bg-center scrolly:after:bg-no-repeat scrolly:after:content-['']",
        )}
      >
        <picture className="relative overflow-clip bg-background [grid-area:1/1] scrolly:absolute scrolly:inset-0">
          <source media="(max-aspect-ratio: 4/5)" srcSet="/foundry-phone.webp" />
          <img
            className="absolute inset-0 size-full origin-[72%_75%] object-cover object-[72%_77%] upright:object-bottom scrolly:animate-descend"
            src="/foundry.webp"
            fetchPriority="high"
            alt=""
          />
        </picture>
        <div className="contents scrolly:absolute scrolly:inset-0 scrolly:block scrolly:animate-pour scrolly:[clip-path:polygon(0_64%,50%_59%,100%_46%,100%_200%,0_200%)]">
          <div className="relative overflow-clip bg-background [grid-area:2/1] after:absolute after:inset-0 after:scrim after:content-[''] compact:after:content-none scrolly:absolute scrolly:inset-0 scrolly:animate-pour-still">
            <img
              className={cn(
                scenePictureClass,
                "origin-[66%_52%] object-[66%_52%] scrolly:animate-approach scrolly:compact:h-[clamp(30svh,100svh_-_27rem,55svh)]",
              )}
              src="/crossing.webp"
              loading="lazy"
              fetchPriority="low"
              alt=""
            />
          </div>
        </div>
      </div>

      <section
        className={cn(
          "relative min-h-svh scroll-mt-[calc(-1*var(--bar))] px-[4vw] pt-[max(7rem,15svh)] pb-[33svh] text-center [grid-area:1/1]",
          "compact:px-[5vw] compact:pt-[max(5.5rem,16svh)] compact:pb-[36svh] short:pt-[5.5rem] squat:pb-52 scrolly:min-h-[120svh]",
        )}
      >
        <Eyebrow className="mb-[clamp(0.8rem,2svh,1.5rem)] justify-center text-foreground before:bg-primary">
          No coding experience needed
        </Eyebrow>
        <h1 className="text-[length:clamp(3rem,min(5.85vw,9.5svh),7rem)] leading-none font-extrabold tracking-[0.01em] [font-variation-settings:'opsz'_60] compact:text-[length:clamp(2rem,min(9.7vw,7svh),4.5rem)] compact:leading-[1.02] squat:text-[length:clamp(2rem,9.5svh,3rem)]">
          Make your own <span className="block text-primary">Roblox game.</span>
        </h1>
        <p className="mx-auto my-[clamp(1rem,2.7svh,2rem)] max-w-[29em] text-balance">
          Describe your dream game. Play it with your friends.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-x-[clamp(1.25rem,2.5vw,3rem)] gap-y-[0.4rem] max-[23rem]:flex-col narrow:gap-x-4 narrow:text-[0.875rem]">
          <a className={buttonVariants()} href="#license">
            Get Rofoundry
            <ArrowRightIcon />
          </a>
          <a className={buttonVariants({ variant: "link", size: "inline" })} href="#features">
            Explore features
            <ArrowDownIcon />
          </a>
        </div>
      </section>

      <section
        id="request"
        onFocus={(event) => {
          if (
            event.target.matches(":focus-visible") &&
            !event.currentTarget.contains(event.relatedTarget)
          ) {
            event.currentTarget.scrollIntoView({ behavior: "instant" });
          }
        }}
        className={cn(sceneClass, "group/request [grid-area:2/1] scrolly:compact:pb-0")}
      >
        <SceneCopy
          label="Voice and chat"
          title={
            <>
              Start with <span className="text-primary">a sentence.</span>
            </>
          }
          className={cn(
            "scrolly:sticky scrolly:top-(--scene-top) scrolly:-mt-[50svh] scrolly:min-h-full scrolly:animate-introduce scrolly:content-center scrolly:self-start",
            "scrolly:compact:content-start",
          )}
        >
          <p>
            Type what you want to happen or hold{" "}
            <Kbd className="group-has-data-[phase=listening]/request:border-primary group-has-data-[phase=listening]/request:text-primary">
              Right Alt
            </Kbd>{" "}
            to say it. Try the change in Roblox Studio, then ask for the next one.
          </p>
          <ComposerDemo />
        </SceneCopy>
      </section>
    </div>
  );
}
