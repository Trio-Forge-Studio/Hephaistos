import "./composer.ts";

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
