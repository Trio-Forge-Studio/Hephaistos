import { QUESTIONS } from "@/components/Faq";

export const HOME = "https://rofoundry.com/";
export const TITLE = "Rofoundry | Build Roblox games with AI";
export const DESCRIPTION =
  "Make your own Roblox game with AI. Describe the gameplay, create 3D objects, design menus and choose when to publish. No coding experience needed.";
export const IMAGE = `${HOME}bridge.jpg`;
export const IMAGE_ALT = "A runner crosses a crumbling bridge in a vast foundry.";
export const SOCIAL_DESCRIPTION =
  "Turn your idea into a Roblox game you can play with friends. No coding experience needed.";

const publisher = { "@id": `${HOME}#organization` };

export const JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      ...publisher,
      name: "Trio Forge Studio",
      url: HOME,
      logo: `${HOME}favicon-512.png`,
    },
    { "@type": "WebSite", name: "Rofoundry", url: HOME, publisher },
    {
      "@type": "SoftwareApplication",
      name: "Rofoundry",
      operatingSystem: "Windows",
      applicationCategory: "DeveloperApplication",
      publisher,
      description: DESCRIPTION,
      image: IMAGE,
      url: HOME,
    },
    {
      "@type": "FAQPage",
      "@id": `${HOME}#faq`,
      mainEntity: QUESTIONS.map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer },
      })),
    },
  ],
}).replaceAll("<", "\\u003c");
