import { useEffect, useRef, useState, type MouseEvent } from "react";

type Film = { title: string; src: string };

function Recording({
  src,
  title,
  poster,
  length,
  onPlay,
}: {
  src: string;
  title: string;
  poster: { src: string; width: number; height: number };
  length: string;
  onPlay: (film: Film) => void;
}) {
  const play = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onPlay({ title, src });
  };
  return (
    <a className="recording" href={src} aria-label={title} onClick={play}>
      <img src={poster.src} loading="lazy" alt="" width={poster.width} height={poster.height} />
      <span>App recording · {length}</span>
    </a>
  );
}

export function Features() {
  const [film, setFilm] = useState<Film>();
  const [note, setNote] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!film) return;
    video.current!.load();
    dialog.current!.showModal();
  }, [film]);

  return (
    <section id="features" aria-label="Rofoundry features">
      <div className="showcase" id="ideas">
        <div>
          <p className="label">Parallel builds · Example</p>
          <h2>Build features side by side.</h2>
          <p>
            Give each feature its own chat with Claude Code or Codex. Run as many as you like in
            separate copies of your game, then choose which changes to keep.
          </p>
        </div>
        <figure className="pizza">
          <img
            src="/demo/pizzeria.webp"
            loading="lazy"
            width="1672"
            height="941"
            alt="A pizza chef brings a pizza out to a delivery rider in a blocky seaside town."
          />
          <figcaption>
            <span>
              <b>Claude Code</b>Add faster ovens.
            </span>
            <span>
              <b>Codex</b>Give riders tips.
            </span>
          </figcaption>
        </figure>
      </div>

      <div className="tools">
        <article className="model">
          <p className="label">3D creation</p>
          <h3>Make your own props.</h3>
          <p>
            Describe a crystal, a crate or a pine tree. Rofoundry uses Blender to make a 3D model
            you can rotate and save for your game.
          </p>
          <Recording
            src="/demo/crystal.mp4"
            title="Watch Rofoundry create a crystal in Blender"
            poster={{ src: "/demo/crystal.webp", width: 1030, height: 682 }}
            length="0:16"
            onPlay={setFilm}
          />
        </article>
        <article className="map">
          <p className="label">Game map</p>
          <h3>See what a change affects.</h3>
          <p>
            Follow the score on screen back to the rules that update and save it. See what else uses
            that score before you change it.
          </p>
          <Recording
            src="/demo/map.mp4"
            title="Watch Rofoundry trace how a score is saved"
            poster={{ src: "/demo/map.webp", width: 2060, height: 1364 }}
            length="0:09"
            onPlay={setFilm}
          />
        </article>
        <article className="race">
          <div>
            <p className="label">Interface previews · Example</p>
            <h3>How does it look on a phone?</h3>
            <p>
              Preview your game’s interface on different screens. Select Boost to see how to pin a
              note to a button for your AI.
            </p>
          </div>
          <fieldset aria-label="Racing interface preview">
            <div className="devices">
              <label>
                <input type="radio" name="device" defaultChecked value="desktop" />
                Desktop
              </label>
              <label>
                <input type="radio" name="device" value="tablet" />
                Tablet
              </label>
              <label>
                <input type="radio" name="device" value="phone" />
                Phone
              </label>
            </div>
            <div className="viewport">
              <img
                src="/demo/kart.webp"
                loading="lazy"
                alt="A blocky kart racer on a tropical track."
              />
              <span className="lap">LAP &nbsp;2 / 3</span>
              <span className="place">
                3<small>rd</small>
              </span>
              <button
                type="button"
                className="boost"
                aria-expanded={note}
                aria-controls="note"
                onClick={() => setNote(!note)}
              >
                Boost
              </button>
              <p id="note" hidden={!note}>
                Make this bigger so it’s easier to tap.
              </p>
            </div>
          </fieldset>
        </article>
      </div>
      <dialog ref={dialog} aria-labelledby="film-title" onClose={() => video.current!.pause()}>
        <form method="dialog">
          <h3 id="film-title">{film?.title}</h3>
          <button type="submit" aria-label="Close recording">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 5l14 14m0-14L5 19" />
            </svg>
          </button>
        </form>
        <video ref={video} src={film?.src} controls autoPlay playsInline></video>
      </dialog>
    </section>
  );
}
