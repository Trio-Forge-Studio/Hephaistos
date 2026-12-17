import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const gap = "gap-[clamp(1.25rem,2.5vw,3rem)]";

export function SiteHeader() {
  return (
    <>
      <a
        className={cn(
          buttonVariants({ variant: "link", size: "inline" }),
          "fixed top-3 left-4 z-30 bg-background px-4 not-focus:-translate-y-[200%]",
        )}
        href="#main"
      >
        Skip to content
      </a>
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-20 flex h-(--bar) items-center justify-between bg-background px-[clamp(1rem,3.5vw,5rem)] text-[0.9rem] max-[23rem]:gap-2 max-[23rem]:px-[0.65rem] scrolly:animate-darken",
          gap,
        )}
      >
        <a className="inline-flex min-h-11 items-center" href="#top" aria-label="Rofoundry home">
          <img
            className="h-auto w-[clamp(144px,11vw,168px)]"
            src="/horizontal-dark.svg"
            width="536"
            height="100"
            alt="Rofoundry"
          />
        </a>
        <nav aria-label="Main" className={cn("flex items-center narrow:hidden", gap)}>
          {[
            ["#request", "How it works"],
            ["#features", "Features"],
            ["#faq", "FAQ"],
          ].map(([href, label]) => (
            <a
              key={href}
              className={buttonVariants({ variant: "link", size: "inline" })}
              href={href}
            >
              {label}
            </a>
          ))}
        </nav>
        <a
          className={cn(
            buttonVariants({ variant: "inverse" }),
            "narrow:px-[0.8em] narrow:text-[0.825rem]",
          )}
          href="#license"
        >
          Get Rofoundry
        </a>
      </header>
    </>
  );
}
