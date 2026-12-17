import { Ink, Scope } from "../desktop/src/renderer/speech/scope.ts";

const demo = document.querySelector<HTMLElement>(".request-example")!;
const composer = demo.querySelector<HTMLElement>(".composer")!;
const draft = demo.querySelector<HTMLElement>(".draft")!;
const plate = demo.querySelector<HTMLElement>(".voice-plate")!;
const canvas = plate.querySelector("canvas")!;
const context = canvas.getContext("2d")!;
const type = demo.querySelector<HTMLButtonElement>(".demo-type")!;
const voice = demo.querySelector<HTMLButtonElement>(".demo-voice")!;
const playback = demo.querySelector<HTMLButtonElement>(".demo-playback")!;
const label = playback.querySelector("span")!;
const icon = playback.querySelector("path")!;
const spinner = demo.querySelector<SVGElement>(".transcribing")!;
const motion = matchMedia("(prefers-reduced-motion: reduce)");

const request = draft.textContent.trim();
const prefix = draft.querySelector("span")!.textContent;
const words = request.slice(prefix.length).trim().replace(/\.$/, "").split(" ");
const letterMs = 72;
const wordMs = 410;
const listenAt = prefix.length * letterMs + 350;
const processAt = listenAt + (words.length + 1) * wordMs;
const finishAt = processAt + 800;
const committed = document.createTextNode("");
const tentative = document.createElement("span");
tentative.className = "tentative";
composer.setAttribute("role", "img");
composer.setAttribute("aria-label", "Example request in Rofoundry. " + request);
draft.replaceChildren(committed, tentative);
demo.querySelector("figcaption")!.hidden = false;

const scope = new Scope();
const ink = new Ink(() => getComputedStyle(plate).color);
const pitchX = (canvas.width * 0.84) / (scope.columns - 1);
const pitchY = (canvas.height * 0.72) / (scope.rows - 1);

function drawScope(ms: number, dt: number) {
  // Syllables and breaths drive the desktop scope without accessing a microphone.
  const beat = (ms / wordMs) * Math.PI;
  const level = 0.13 + 0.52 * Math.abs(Math.sin(beat) * Math.cos(beat * 1.65));
  scope.step(level, dt);
  plate.style.setProperty("--glow", scope.glow.toFixed(2));
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = ink.read(performance.now());
  for (let i = 0; i < scope.columns; i += 2) {
    const offset = i * scope.rows;
    const column = scope.fresh.subarray(offset, offset + scope.rows);
    const first = column.findIndex((value) => value > 0.3);
    const last = column.findLastIndex((value) => value > 0.3);
    const top = first < 0 ? (scope.rows - 1) / 2 : first;
    const width = pitchX * 0.95;
    const height = Math.max(width, (last - first + 0.8) * pitchY);
    const x = canvas.width * 0.08 + i * pitchX - width / 2;
    const y = canvas.height * 0.14 + (top - 0.4) * pitchY;
    context.globalAlpha = 0.3 + 0.7 * Math.max(...scope.dots.subarray(offset, offset + scope.rows));
    context.beginPath();
    context.roundRect(x, y, width, height, width / 2);
    context.fill();
  }
}

let elapsed = 0;
let paused = false;
let visible = false;
let frame = 0;
let last = 0;

function render(dt: number) {
  const done = elapsed >= finishAt;
  const typing = elapsed < listenAt;
  const processing = !done && elapsed >= processAt;
  const phase = done ? "ready" : typing ? "typing" : processing ? "processing" : "listening";
  if (demo.dataset.phase !== phase) {
    demo.dataset.phase = phase;
    type.ariaPressed = String(typing);
    voice.ariaPressed = String(!typing && !done);
    plate.toggleAttribute("data-leaving", typing || done);
    plate.dataset.mode = processing ? "processing" : "listening";
    scope.setMode(processing ? "processing" : "listening");
    ink.stale(performance.now());
  }
  const speechMs = elapsed - listenAt;
  let text = request;
  let preview = "";
  if (typing && !motion.matches) {
    text = prefix.slice(0, Math.floor(elapsed / letterMs) + 1);
  } else if (!typing && !done) {
    drawScope(speechMs, dt);
    if (!motion.matches) {
      const count = Math.min(words.length, Math.floor(speechMs / wordMs));
      const confirmed = Math.max(0, count - 2);
      text = [prefix, ...words.slice(0, confirmed)].join(" ");
      preview = " " + (count ? words.slice(confirmed, count).join(" ") : "Listening…");
      if (processing) spinner.style.transform = `rotate(${(elapsed - processAt) * 0.45}deg)`;
    }
  }
  if (committed.data !== text) committed.data = text;
  if (tentative.textContent !== preview) tentative.textContent = preview;
}

function tick(now: number) {
  const dt = now - last;
  last = now;
  elapsed += dt;
  render(dt / 1000);
  if (elapsed < finishAt) frame = requestAnimationFrame(tick);
  else sync();
}

function sync() {
  cancelAnimationFrame(frame);
  const done = elapsed >= finishAt;
  playback.hidden = motion.matches;
  label.textContent = done ? "Replay demo" : paused ? "Resume" : "Pause";
  icon.setAttribute(
    "d",
    done ? "M3 11a9 9 0 1 1 2.5 7M3 4v7h7" : paused ? "M6 4l13 8-13 8z" : "M8 5v14m8-14v14",
  );
  if (visible && !document.hidden && !paused && !done && !motion.matches) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

function start(at: number) {
  elapsed = at;
  paused = false;
  scope.reset();
  if (motion.matches) {
    scope.step(0.6, 0.25);
    scope.step(0.45, 0.25);
  }
  render(0);
  sync();
}

type.addEventListener("click", () => start(0));
voice.addEventListener("click", () => start(listenAt));
playback.addEventListener("click", () => {
  if (elapsed >= finishAt) return start(0);
  paused = !paused;
  sync();
});
document.addEventListener("visibilitychange", sync);
const reset = () => start(motion.matches ? listenAt : 0);
motion.addEventListener("change", reset);
reset();
new IntersectionObserver(
  ([entry]) => {
    visible = !!entry && entry.intersectionRatio >= 0.7;
    sync();
  },
  { threshold: 0.7 },
).observe(composer);
