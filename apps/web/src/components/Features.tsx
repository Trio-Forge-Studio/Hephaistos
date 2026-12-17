import { Eyebrow } from "@/components/Eyebrow";
import { Hud, hudScreenClass } from "@/components/Hud";
import { InterfacePreview } from "@/components/InterfacePreview";
import { Recording, useRecordingDialog } from "@/components/Recording";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const prompt =
  "rounded-lg border border-[#ffffff36] bg-[#100e0ded] px-[min(3cqw,1em)] py-[0.7em] text-[length:clamp(0.75rem,2.4cqw,1.1rem)]";

function ParallelBuilds() {
  return (
    <div className="mb-[clamp(3rem,6vw,6rem)] grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)] items-center gap-[6vw] narrow:grid-cols-[minmax(0,1fr)] narrow:gap-6">
      <div>
        <Eyebrow className="text-current">Parallel builds · Example</Eyebrow>
        <h2 className="my-[1.4rem] squat:my-4 squat:text-[length:clamp(2rem,4.5vw,3rem)]">
          Build features side by side.
        </h2>
        <p className="max-w-[29em]">
          Give each feature its own chat with Claude Code or Codex. Run as many as you like in
          separate copies of your game, then choose which changes to keep.
        </p>
      </div>
      <figure
        className={cn(hudScreenClass, "overflow-hidden rounded-xl bg-card text-card-foreground")}
      >
        <img
          src="/demo/pizzeria.webp"
          srcSet="/demo/pizzeria-800.webp 800w, /demo/pizzeria-1280.webp 1280w, /demo/pizzeria.webp 1672w"
          sizes="auto, 100vw"
          loading="lazy"
          width="1672"
          height="941"
          alt="A pizza chef brings a pizza out to a delivery rider in a blocky seaside town."
        />
        <Hud />
        <figcaption className="absolute bottom-0 grid w-full grid-cols-2 gap-[min(2cqw,0.7rem)] px-[5%] pb-[5%]">
          {[
            ["Claude Code", "Add faster ovens."],
            ["Codex", "Give riders tips."],
          ].map(([agent, request]) => (
            <span key={agent} className={prompt}>
              <b className="block font-mono text-[0.83em]/[1.6] font-medium text-primary">
                {agent}
              </b>
              {request}
            </span>
          ))}
        </figcaption>
      </figure>
    </div>
  );
}

export function Features() {
  const recording = useRecordingDialog();

  return (
    <section
      id="features"
      aria-label="Rofoundry features"
      className="bg-primary px-(--edge) py-[clamp(4rem,8vw,9rem)] text-primary-foreground squat:py-8"
    >
      <ParallelBuilds />

      <div className="grid grid-cols-2 gap-(--gap) [--gap:clamp(0.8rem,1.2vw,1.25rem)] max-md:grid-cols-1">
        <Card className="gap-[1.6rem]">
          <CardHeader>
            <Eyebrow>3D creation</Eyebrow>
            <CardTitle>Make your own props.</CardTitle>
            <CardDescription>
              Describe a crystal, a crate or a pine tree. Rofoundry uses Blender to make a 3D model
              you can rotate and save for your game.
            </CardDescription>
          </CardHeader>
          <Recording
            film={{
              src: "/demo/crystal.mp4",
              title: "Watch Rofoundry create a crystal in Blender",
              description:
                "In Assets, the creator selects 3D, types “Purple crystal cluster on a rock base” and selects Generate. They rotate the model to inspect it, then select Keep.",
            }}
            poster={{ src: "/demo/crystal.webp", width: 1030, height: 682 }}
            length="0:16"
            onPlay={recording.play}
          />
        </Card>
        <Card className="gap-[1.6rem]">
          <CardHeader>
            <Eyebrow>Game map</Eyebrow>
            <CardTitle>See what a change affects.</CardTitle>
            <CardDescription>
              Follow the score on screen back to the rules that update and save it. See what else
              uses that score before you change it.
            </CardDescription>
          </CardHeader>
          <Recording
            film={{
              src: "/demo/map.mp4",
              title: "Watch Rofoundry trace how a score is saved",
              description:
                "On the Crystal Rush map, the creator selects Score display and follows its link to Saved progress. Saved progress uses Starting score and is used by Tap to count, Score display and Duplicate protection.",
            }}
            poster={{ src: "/demo/map.webp", width: 2060, height: 1364 }}
            length="0:09"
            onPlay={recording.play}
          />
        </Card>
        <Card className="md:col-span-full md:grid md:grid-cols-[5fr_7fr] md:items-center md:gap-[calc(var(--gap)_+_2*var(--card-spacing))] max-md:pb-0">
          <CardHeader>
            <Eyebrow>Interface previews · Example</Eyebrow>
            <CardTitle>How does it look on a phone?</CardTitle>
            <CardDescription>
              Preview your game’s interface on different screens. Select Boost to see how to pin a
              note to a button for your AI.
            </CardDescription>
          </CardHeader>
          <InterfacePreview className="max-md:-mx-(--card-spacing) max-md:mt-[1.6rem]" />
        </Card>
      </div>
      {recording.dialog}
    </section>
  );
}
