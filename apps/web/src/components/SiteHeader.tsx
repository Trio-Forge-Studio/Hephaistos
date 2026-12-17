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
      <header className="fixed inset-x-0 top-0 z-20 h-(--bar) bg-background scrolly:animate-darken">
        <nav
          aria-label="Main"
          className={cn(
            "flex h-full items-center justify-between px-[clamp(1rem,3.5vw,5rem)] text-[0.9rem] max-[25rem]:gap-2 max-[25rem]:px-3",
            gap,
          )}
        >
          <a className="inline-flex min-h-11 items-center" href="#top" aria-label="Rofoundry home">
            <img
              className="h-auto w-[clamp(144px,11vw,168px)] max-[25rem]:w-[clamp(6rem,34vw,8.5rem)]"
              src="/horizontal-dark.svg"
              width="536"
              height="100"
              alt="Rofoundry"
            />
          </a>
          <div className={cn("flex items-center narrow:hidden", gap)}>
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
          </div>
          <div className="flex items-center gap-[clamp(0.65rem,2vw,2rem)] whitespace-nowrap max-[25rem]:text-[0.825rem]">
            <a className={buttonVariants({ variant: "link", size: "inline" })} href="/sign-in">
              Sign in
            </a>
            <a
              className={cn(
                buttonVariants({ variant: "inverse" }),
                "narrow:px-[0.8em] narrow:text-[0.825rem]",
              )}
              href="#license"
            >
              Get Rofoundry
            </a>
          </div>
        </nav>
      </header>
    </>
  );
}
