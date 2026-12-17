import { createFileRoute } from "@tanstack/react-router";

import { Composer } from "../Composer.tsx";
import { Features } from "../Features.tsx";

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
    links: [{ rel: "canonical", href: URL }],
  }),
  component: Home,
});

function Arrow({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const DOWN = "M12 4v16m-7-7 7 7 7-7";

function Home() {
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header>
        <a href="#top" aria-label="Rofoundry home">
          <img src="/horizontal-dark.svg" width="536" height="100" alt="Rofoundry" />
        </a>
        <nav aria-label="Main">
          <a href="#request">How it works</a>
          <a href="#features">Features</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div className="header-account">
          <a href="/sign-in">Sign in</a>
          <a className="button" href="#license">
            Get Rofoundry
          </a>
        </div>
      </header>

      <main id="main">
        <div className="story">
          <div className="stage" aria-hidden="true">
            <picture>
              <source media="(max-aspect-ratio: 4/5)" srcSet="/foundry-phone.webp" />
              <img src="/foundry.webp" fetchPriority="high" alt="" />
            </picture>
            <div className="reveal">
              <div className="crossing">
                <img src="/crossing.webp" alt="" />
              </div>
            </div>
          </div>
          <section className="opening">
            <p className="label">No coding experience needed</p>
            <h1>
              Make your own <span>Roblox game.</span>
            </h1>
            <p className="intro">Describe your dream game. Play it with your friends.</p>
            <div className="actions">
              <a className="button" href="#license">
                Get Rofoundry
                <Arrow d="M4 12h16m-7-7 7 7-7 7" />
              </a>
              <a href="#features">
                Explore features
                <Arrow d={DOWN} />
              </a>
            </div>
          </section>

          <section id="request" className="scene">
            <div className="scene-copy">
              <p className="label">Voice and chat</p>
              <h2>
                Start with <span>a sentence.</span>
              </h2>
              <p>
                Type what you want to happen or hold <kbd>Right Alt</kbd> to say it. Try the change
                in Roblox Studio, then ask for the next one.
              </p>
              <Composer />
            </div>
          </section>
        </div>

        <Features />

        <section id="publish" className="scene beacon">
          <img src="/beacon.webp" loading="lazy" alt="" />
          <div className="scene-copy">
            <p className="label">Publishing</p>
            <h2>
              You decide <span>what goes live.</span>
            </h2>
            <p>
              Try the update in a separate Roblox place first. When you’re happy with it, approve
              that same version for your players. Your project stays on your PC.
            </p>
          </div>
        </section>

        <section id="license">
          <p className="label">Rofoundry for Windows</p>
          <h2>One lifetime license.</h2>
          <p>Pay once for the Windows app. Your Claude Code or Codex plan is separate.</p>
          <p>We’ll announce the price and open sales at launch.</p>
          <a href="#setup">
            Check what you’ll need
            <Arrow d={DOWN} />
          </a>
        </section>

        <section id="faq">
          <h2>Before you start</h2>
          <div>
            <details>
              <summary>Do I need to know how to code?</summary>
              <p>
                No. Start with a sentence about what players do in your game. Once you’ve played it,
                ask for changes in the same conversation.
              </p>
            </details>
            <details>
              <summary>What do I need to get started?</summary>
              <p id="setup">
                You’ll need a Windows x64 PC, Roblox Studio, Git and your own account for Claude
                Code or Codex. Sign in to Studio to open your game.
              </p>
            </details>
            <details>
              <summary>Can I make the art and sounds too?</summary>
              <p>
                Yes. Create icons in Rofoundry, make 3D models with Blender, or connect ElevenLabs
                for sound effects and music. Your game’s library keeps the versions you save.
              </p>
            </details>
            <details>
              <summary>What does the license cover?</summary>
              <p>
                The one-time purchase gives you lifetime access to the Rofoundry desktop app. Your
                Claude Code or Codex plan is separate. Optional services such as ElevenLabs bill you
                directly.
              </p>
            </details>
            <details>
              <summary>Where does my game live?</summary>
              <p>
                Your game files stay on your PC. You choose when to share your game, and Rofoundry
                asks for your approval before every upload to Roblox.
              </p>
            </details>
          </div>
        </section>
      </main>
      <footer>
        <p>Rofoundry by Trio Forge Studio</p>
        <p>Rofoundry is not affiliated with Roblox.</p>
        <a href="#top">
          Back to top
          <Arrow d="M12 20V4m-7 7 7-7 7 7" />
        </a>
      </footer>
    </>
  );
}
