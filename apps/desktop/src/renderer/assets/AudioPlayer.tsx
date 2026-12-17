import { useMessages, registry, messagesAtom } from "../i18n/runtime.ts";
import type { AssetSample } from "@rofoundry/contracts";
import { LoaderCircle, Pause, Play, Repeat, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { formats, kindIcons } from "./catalogModel.ts";
import type { AssetsApi } from "./useAssets.ts";
import "./audio.css";

type PlayerProps = {
  sample: AssetSample;
  file: AssetsApi["file"];
  label: string;
  actions?: ReactNode;
};

export function clock(seconds: number, precise = false, tag = registry.get(messagesAtom).tag) {
  const whole = Math.floor(seconds);
  return (
    Math.floor(whole / 60) +
    ":" +
    String(whole % 60).padStart(2, "0") +
    (precise ? (tag === "fr-FR" ? "," : ".") + (Math.floor(seconds * 10) % 10) : "")
  );
}

const bars = 180;

export function waveform(channels: readonly Float32Array[]) {
  const peaks = new Float32Array(bars);
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i++) {
      const bucket = Math.floor((i * bars) / samples.length);
      peaks[bucket] = Math.max(peaks[bucket]!, Math.abs(samples[i]!));
    }
  }
  const max = Math.max(0.001, ...peaks);
  return Array.from(peaks, (peak, i) => {
    const height = Math.round((peak / max) * 46);
    return `M${i * 4 + 2} ${50 - height}v${2 * height || 0.1}`;
  }).join("");
}

async function decodeWaveform(bytes: ArrayBuffer) {
  const decoder = new OfflineAudioContext(1, 1, 22050);
  const buffer = await decoder.decodeAudioData(bytes);
  return waveform(
    Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)),
  );
}

export function AudioPlayer({ sample, file, label, actions }: PlayerProps) {
  const t = useMessages();
  const Icon = kindIcons[sample.kind];
  const [loop, setLoop] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const level = muted ? 0 : Math.round(volume * 100);
  const volumeStyle: CSSProperties & { "--volume": string } = { "--volume": level + "%" };
  return (
    <section className="audio-player" aria-label={t.assets.audioPreview}>
      <header>
        <span className="audio-icon">
          <Icon size={20} />
        </span>
        <div className="audio-track" aria-live="polite">
          <h3 title={sample.name}>{sample.name}</h3>
          <p>
            {label} · {t.assets.generators[sample.generator]} · {formats[sample.mime]}
          </p>
        </div>
        {actions}
      </header>
      <Transport
        key={sample.id}
        id={sample.id}
        file={file}
        loop={loop}
        volume={muted ? 0 : volume}
        controls={
          <>
            <button
              type="button"
              aria-label={t.assets.loop}
              title={t.assets.loop}
              aria-pressed={loop}
              onClick={() => setLoop(!loop)}
            >
              <Repeat size={16} />
            </button>
            <div className="audio-volume">
              <button
                type="button"
                aria-label={muted || !volume ? t.assets.unmute : t.assets.mute}
                title={muted || !volume ? t.assets.unmute : t.assets.mute}
                onClick={() => {
                  if (!volume) setVolume(1);
                  setMuted(!!volume && !muted);
                }}
              >
                {muted || !volume ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
              <input
                type="range"
                min="0"
                max="100"
                aria-label={t.assets.volume}
                style={volumeStyle}
                value={level}
                onChange={(event) => {
                  setMuted(false);
                  setVolume(event.currentTarget.valueAsNumber / 100);
                }}
              />
            </div>
          </>
        }
      />
    </section>
  );
}

function Transport({
  id,
  file,
  volume,
  loop,
  controls,
}: {
  id: string;
  file: AssetsApi["file"];
  volume: number;
  loop: boolean;
  controls: ReactNode;
}) {
  const t = useMessages();
  const player = useRef<HTMLAudioElement>(null);
  const [attempt, retry] = useState(0);
  const [path, setPath] = useState("");
  const [duration, setDuration] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<"audioLoad" | "audioPlay" | "">("");
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const audio = player.current;
    if (!audio) return undefined;
    let active = true;
    let url = "";
    async function load(element: HTMLAudioElement) {
      try {
        const { data, mime } = await file(id);
        if (!active) return;
        const bytes = Uint8Array.fromBase64(data);
        url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        element.src = url;
        const shape = await decodeWaveform(bytes.buffer).catch(() => "");
        if (active) setPath(shape);
      } catch {
        if (active) setError("audioLoad");
      }
    }
    const timer = window.setTimeout(() => void load(audio), attempt ? 0 : 100);
    return () => {
      active = false;
      window.clearTimeout(timer);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, id, attempt]);

  useEffect(() => {
    if (player.current) player.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    const audio = player.current;
    if (!playing || !audio) return undefined;
    let frame = requestAnimationFrame(update);
    function update() {
      if (!audio) return;
      setElapsed(audio.currentTime);
      frame = requestAnimationFrame(update);
    }
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  function toggle() {
    const audio = player.current;
    if (!audio) return;
    if (error) {
      setError("");
      setDuration(0);
      setElapsed(0);
      setPath("");
      retry(attempt + 1);
    } else if (audio.paused) {
      void audio.play().catch(() => {
        if (player.current === audio) setError("audioPlay");
      });
    } else {
      audio.pause();
    }
  }
  const precise = duration > 0 && duration < 10;
  const progress = (duration ? Math.min(1, elapsed / duration) : 0) * 100;
  const action = error ? t.assets.retry : playing ? t.assets.pause : t.assets.play;
  return (
    <>
      <audio
        ref={player}
        loop={loop}
        preload="auto"
        onDurationChange={({ currentTarget }) =>
          setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)
        }
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setElapsed(duration)}
        onSeeked={({ currentTarget }) => setElapsed(currentTarget.currentTime)}
        onError={() => setError("audioPlay")}
      />
      <div className="audio-timeline">
        <svg viewBox={`0 0 ${bars * 4} 100`} preserveAspectRatio="none" aria-hidden="true">
          <path d={path || `M0 50H${bars * 4}`} />
          <path
            d={path || `M0 50H${bars * 4}`}
            style={{ clipPath: `inset(0 ${100 - progress}% 0 0)` }}
          />
        </svg>
        <span className="audio-playhead" style={{ left: progress + "%" }} />
        {hover !== null && duration > 0 && (
          <span className="audio-hover" style={{ left: hover * 100 + "%" }}>
            <span>{clock(hover * duration, precise, t.tag)}</span>
          </span>
        )}
        <input
          type="range"
          aria-label={t.assets.seek}
          aria-valuetext={t.assets.position(
            clock(elapsed, precise, t.tag),
            clock(duration, precise, t.tag),
          )}
          min={0}
          max={duration}
          step={0.01}
          value={Math.min(duration, elapsed)}
          disabled={!duration}
          onPointerMove={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setHover(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)));
          }}
          onPointerLeave={() => setHover(null)}
          onChange={({ currentTarget }) => {
            if (player.current) player.current.currentTime = currentTarget.valueAsNumber;
            setElapsed(currentTarget.valueAsNumber);
          }}
        />
      </div>
      <div className="audio-controls">
        <button
          type="button"
          className="audio-play"
          aria-label={action}
          title={action}
          onClick={toggle}
          disabled={!duration && !error}
        >
          {error ? (
            <RotateCcw size={17} />
          ) : !duration ? (
            <LoaderCircle size={17} className="animate-spin" />
          ) : playing ? (
            <Pause size={16} fill="currentColor" />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
        </button>
        <span className="audio-time">
          {clock(elapsed, precise, t.tag)}{" "}
          <span>/ {duration ? clock(duration, precise, t.tag) : "–:––"}</span>
        </span>
        {controls}
      </div>
      {error && <p role="alert">{t.assets[error]}</p>}
    </>
  );
}
