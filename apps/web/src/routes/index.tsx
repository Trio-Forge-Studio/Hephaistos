import { createFileRoute } from "@tanstack/react-router";

import { Faq } from "@/components/Faq";
import { Features } from "@/components/Features";
import { License } from "@/components/License";
import { Publish } from "@/components/Publish";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { Story } from "@/components/Story";
import { monoFont } from "@/fonts";

const TITLE = "Rofoundry | Build Roblox games with AI";
const URL = "https://rofoundry.com/";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      {
        name: "description",
        content:
          "Make your own Roblox game with AI. Describe the gameplay, create 3D objects, design menus and choose when to publish. No coding experience needed.",
      },
      { property: "og:title", content: TITLE },
      {
        property: "og:description",
        content:
          "Turn your idea into a Roblox game you can play with friends. No coding experience needed.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: URL },
      { property: "og:image", content: `${URL}bridge.jpg` },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:image:alt",
        content: "A runner crosses a crumbling bridge in a vast foundry.",
      },
    ],
    links: [{ rel: "canonical", href: URL }, monoFont],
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
