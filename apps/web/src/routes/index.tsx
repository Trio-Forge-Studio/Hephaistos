import { createFileRoute } from "@tanstack/react-router";

import { Faq } from "@/components/Faq";
import { Features } from "@/components/Features";
import { License } from "@/components/License";
import { Publish } from "@/components/Publish";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Story } from "@/components/Story";
import { DESCRIPTION, HOME, IMAGE, IMAGE_ALT, JSON_LD, SOCIAL_DESCRIPTION, TITLE } from "@/seo";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: SOCIAL_DESCRIPTION },
      { property: "og:site_name", content: "Rofoundry" },
      { property: "og:locale", content: "en_US" },
      { property: "og:type", content: "website" },
      { property: "og:url", content: HOME },
      { property: "og:image", content: IMAGE },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: IMAGE_ALT },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: TITLE },
      { name: "twitter:description", content: SOCIAL_DESCRIPTION },
      { name: "twitter:image", content: IMAGE },
      { name: "twitter:image:alt", content: IMAGE_ALT },
    ],
    links: [
      { rel: "canonical", href: HOME },
      { rel: "manifest", href: "/site.webmanifest" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png" },
    ],
    scripts: [{ type: "application/ld+json", children: JSON_LD }],
  }),
  component: Home,
});

function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <Story />
        <Features />
        <Publish />
        <License />
        <Faq />
      </main>
      <SiteFooter />
    </>
  );
}
