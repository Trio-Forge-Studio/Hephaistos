import { ArrowDownIcon } from "lucide-react";

import { Eyebrow } from "@/components/Eyebrow";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function License() {
  return (
    <section id="license" className="px-(--edge) py-[clamp(4rem,8vw,9rem)] text-center">
      <Eyebrow className="justify-center">Rofoundry for Windows</Eyebrow>
      <h2 className="mx-auto mt-[1.4rem] mb-[1.8rem] text-[length:clamp(3rem,6vw,7rem)]">
        One lifetime license.
      </h2>
      <p>Pay once for the Windows app. Your Claude Code or Codex plan is separate.</p>
      <p className="text-muted-foreground">We’ll announce the price and open sales at launch.</p>
      <a
        className={cn(
          buttonVariants({ variant: "link", size: "inline" }),
          "mt-5 text-primary hover:text-foreground",
        )}
        href="#setup"
      >
        Check what you’ll need
        <ArrowDownIcon />
      </a>
    </section>
  );
}
