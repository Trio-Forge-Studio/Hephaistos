const crystals = Array.from(document.querySelectorAll<HTMLButtonElement>(".pickups button"));
const count = document.querySelector<HTMLElement>(".count")!;
const shop = document.querySelector<HTMLElement>(".shop")!;
const companion = document.querySelector<HTMLElement>(".companion")!;
const reset = document.querySelector<HTMLButtonElement>(".reset")!;
const hint = document.querySelector<HTMLElement>(".try-it")!;
const instruction = hint.textContent;

for (const crystal of crystals) {
  crystal.addEventListener("click", () => {
    crystal.hidden = true;
    const remaining = crystals.filter((item) => !item.hidden);
    count.textContent = String(crystals.length - remaining.length);
    if (remaining.length) {
      hint.textContent = remaining.length === 1 ? "One more crystal!" : "Two more crystals to go.";
      remaining[0]?.focus({ preventScroll: true });
    } else {
      hint.textContent = "Trade your three crystals for a pet.";
      shop.hidden = false;
      shop.querySelector("button")?.focus({ preventScroll: true });
    }
  });
}

for (const pet of shop.querySelectorAll("button")) {
  pet.addEventListener("click", () => {
    shop.hidden = true;
    count.textContent = "0";
    companion.querySelector("span")!.className = "sprite " + pet.value;
    companion.hidden = false;
    hint.textContent = `Your ${pet.value} joined you!`;
    reset.focus({ preventScroll: true });
  });
}

reset.addEventListener("click", () => {
  shop.hidden = true;
  companion.hidden = true;
  count.textContent = "0";
  hint.textContent = instruction;
  for (const crystal of crystals) crystal.hidden = false;
  crystals[0]?.focus({ preventScroll: true });
});

const boost = document.querySelector<HTMLButtonElement>(".boost")!;
const comment = document.getElementById("note")!;
boost.addEventListener("click", () => {
  comment.hidden = !comment.hidden;
  boost.ariaExpanded = String(!comment.hidden);
});

const dialog = document.querySelector("dialog")!;
const video = dialog.querySelector("video")!;
for (const link of document.querySelectorAll<HTMLAnchorElement>(".recording")) {
  link.addEventListener("click", (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    dialog.querySelector("h3")!.textContent = link.ariaLabel;
    video.src = link.href;
    dialog.showModal();
  });
}

dialog.addEventListener("close", () => {
  video.pause();
});
