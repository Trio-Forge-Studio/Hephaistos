import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

export const QUESTIONS: Array<{ question: string; answer: string; id?: string }> = [
  {
    question: "Do I need to know how to code?",
    answer:
      "No. Start with a sentence about what players do in your game. Once you’ve played it, ask for changes in the same conversation.",
  },
  {
    question: "What do I need to get started?",
    answer:
      "You’ll need a Windows x64 PC, Roblox Studio, Git and your own account for Claude Code or Codex. Sign in to Studio to open your game.",
    id: "setup",
  },
  {
    question: "Can I make the art and sounds too?",
    answer:
      "Yes. Create icons in Rofoundry, make 3D models with Blender, or connect ElevenLabs for sound effects and music. Your game’s library keeps the versions you save.",
  },
  {
    question: "What does the license cover?",
    answer:
      "The one-time purchase gives you lifetime access to the Rofoundry desktop app. Your Claude Code or Codex plan is separate. Optional services such as ElevenLabs bill you directly.",
  },
  {
    question: "Where does my game live?",
    answer:
      "Your game files stay on your PC. You choose when to share your game, and Rofoundry asks for your approval before every upload to Roblox.",
  },
];

export function Faq() {
  return (
    <section
      id="faq"
      className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.25fr)] gap-[6vw] border-t px-(--edge) py-[clamp(4rem,8vw,9rem)] narrow:grid-cols-[minmax(0,1fr)] narrow:gap-6"
    >
      <h2 className="text-[length:clamp(2.4rem,4vw,4rem)]">Before you start</h2>
      {/* Closed answers stay in the page, so find in page and a link to #setup open them. */}
      <Accordion multiple hiddenUntilFound>
        {QUESTIONS.map(({ question, answer, id }) => (
          <AccordionItem key={question}>
            <AccordionTrigger>{question}</AccordionTrigger>
            <AccordionContent>
              <p id={id} className="max-w-[35em] scroll-mt-24">
                {answer}
              </p>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
