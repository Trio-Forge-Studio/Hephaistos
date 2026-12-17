import type { GameMap } from "@rofoundry/contracts";
import { ArrowUpRight, Maximize, Minus, Network, Plus, Search, X } from "lucide-react";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from "react";
import {
  graphBounds,
  layoutFeatures,
  zoomAt,
  type Camera,
  type GraphNode,
  type Point,
} from "./featureGraph.ts";
import { createFeatureMotion } from "./featureMotion.ts";
import type { Messages } from "../i18n/en/index.ts";

const colors = [
  "light-dark(#3672be, #80ace4)",
  "light-dark(#258367, #69bca4)",
  "light-dark(#b05367, #de8b9b)",
  "light-dark(#8a60b4, #bba1dd)",
  "light-dark(#a06e24, #d6b273)",
  "light-dark(#268095, #70bbd1)",
  "light-dark(#728537, #afc47c)",
  "light-dark(#b75c39, #e99770)",
];

function tint(node: GraphNode): CSSProperties & { "--node": string } {
  return { "--node": colors[node.color % colors.length] ?? "var(--color-ember)" };
}

function nodeButton(target: EventTarget) {
  return target instanceof Element ? target.closest("button") : null;
}

type Drag = {
  start: Point;
  camera: Camera;
  node?: GraphNode;
  moved: boolean;
};

/**
 * The game map's graph. It takes its messages rather than reading the app's language, so the
 * website can draw it too.
 */
export function FeatureMap({
  name,
  map,
  t,
  minScale = 0,
}: {
  name: string;
  map: GameMap;
  t: Pick<Messages, "projects" | "tag">;
  /** The smallest scale the map opens at, so that a narrow map keeps its nodes large enough. */
  minScale?: number;
}) {
  const layout = useMemo(() => layoutFeatures(map.features, name), [map.features, name]);
  const graph = useMemo(
    () => ({
      nodes: layout.nodes,
      links: map.links,
      key: JSON.stringify([layout.nodes.map(({ id, parent }) => [id, parent]), map.links]),
    }),
    [layout.nodes, map.links],
  );
  const [seed, setSeed] = useState(graph);
  if (seed.key !== graph.key) setSeed(graph);
  const motion = useRef<ReturnType<typeof createFeatureMotion> | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1280, height: 710 });
  const [view, setView] = useState<Camera>();
  const [positions, setPositions] = useState<ReadonlyMap<string, Point>>(new Map());
  const [selection, setSelection] = useState<string>();
  const [hover, setHover] = useState<string>();
  const [query, setQuery] = useState("");
  const [connections, setConnections] = useState(false);
  const drag = useRef<Drag | null>(null);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    function updateMotion() {
      motion.current?.stop();
      motion.current = reduced.matches
        ? null
        : createFeatureMotion(seed.nodes, setPositions, seed.links);
    }
    updateMotion();
    reduced.addEventListener("change", updateMotion);
    return () => {
      reduced.removeEventListener("change", updateMotion);
      motion.current?.stop();
    };
  }, [seed]);

  const nodes = layout.nodes.map((node) => ({ ...node, ...positions.get(node.id) }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const selected = selection ? byId.get(selection) : undefined;
  const active = (hover && byId.get(hover)) || selected;
  const related = new Set<string>();
  const links = [];
  if (active || connections) {
    for (const { from, to } of map.links) {
      const lit = active?.id === from || active?.id === to;
      if (!lit && !connections) continue;
      const a = byId.get(from);
      const b = byId.get(to);
      if (!a || !b) continue;
      if (lit) related.add(active?.id === from ? to : from);
      links.push({ a, b, lit });
    }
  }
  const term = query.trim().toLowerCase();
  const matchFlags = useMemo(
    () =>
      term
        ? layout.nodes.map((node) => node.kind !== "game" && node.name.toLowerCase().includes(term))
        : undefined,
    [layout.nodes, term],
  );
  const matches = matchFlags ? nodes.filter((_, index) => matchFlags[index]) : [];
  const bounds = graphBounds(nodes);
  const inset = selected ? 296 : 0;
  const fitScale = (panel: number) =>
    Math.min(
      1.1,
      Math.max(1, size.width - panel - 48) / bounds.width,
      Math.max(1, size.height - 142) / bounds.height,
    );
  const fit = Math.max(minScale, fitScale(inset));
  const camera = view ?? {
    scale: fit,
    x: -bounds.center.x * fit - inset / 2,
    y: -bounds.center.y * fit,
  };
  const { scale, x, y } = camera;
  function closeDetails() {
    setView(undefined);
    setSelection(undefined);
    setQuery("");
  }
  function focus(node: GraphNode) {
    if (node.kind === "game") return closeDetails();
    setSelection(node.id);
    setHover(undefined);
    setQuery("");
    const showAll = fitScale(296) >= 0.72;
    setView(showAll ? undefined : { x: -node.x - 148, y: -node.y, scale: 1 });
  }
  function zoom(factor: number, point: Point = { x: 0, y: 0 }) {
    setView(zoomAt(camera, point, Math.min(3, Math.max(Math.min(fit, 0.35), scale * factor))));
  }
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const target = nodeButton(event.target);
    const id = target?.dataset.node;
    const node = id ? byId.get(id) : undefined;
    (target ?? event.currentTarget).setPointerCapture(event.pointerId);
    drag.current = {
      start: { x: event.clientX, y: event.clientY },
      camera,
      moved: false,
      ...(node && { node }),
    };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || !event.isPrimary || !event.buttons) return;
    const dx = event.clientX - d.start.x;
    const dy = event.clientY - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved && d.node) setView(d.camera);
    d.moved = true;
    const node = d.node;
    if (node) {
      const point = { x: node.x + dx / d.camera.scale, y: node.y + dy / d.camera.scale };
      if (motion.current) motion.current.drag(node.id, point);
      else setPositions((old) => new Map(old).set(node.id, point));
    } else setView({ ...d.camera, x: d.camera.x + dx, y: d.camera.y + dy });
  }

  return (
    <div
      className="map-explorer"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          if (query) setQuery("");
          else closeDetails();
        }
      }}
    >
      <div
        className="map-viewport"
        ref={viewport}
        onWheel={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          zoom(Math.exp(-event.deltaY * 0.0015), {
            x: event.clientX - rect.left - rect.width / 2,
            y: event.clientY - rect.top - rect.height / 2,
          });
        }}
        onPointerDown={startDrag}
        onPointerMove={move}
        onLostPointerCapture={(event) => {
          if (event.isPrimary && drag.current?.node && drag.current.moved)
            motion.current?.release();
        }}
        onPointerCancel={() => {
          motion.current?.release();
          drag.current = null;
        }}
        onClick={(event) => {
          if (!drag.current?.moved || event.detail === 0) {
            const id = nodeButton(event.target)?.dataset.node;
            const node = id ? byId.get(id) : undefined;
            if (node) focus(node);
            else if (selection) closeDetails();
            else setQuery("");
          }
          drag.current = null;
        }}
      >
        <div
          className="map-plane"
          data-compact={scale < 0.52 || undefined}
          style={{
            transform: `translate(${x}px,${y}px) scale(${scale})`,
            fontSize: Math.min(1.6, Math.max(1, 0.94 / scale)) * 16,
          }}
        >
          <svg width="1" height="1" aria-hidden="true" className="map-lines">
            {nodes.map((node) => {
              const parent = node.parent ? byId.get(node.parent) : undefined;
              if (!parent) return null;
              const lit =
                active &&
                (active.id === node.id ||
                  active.id === parent.id ||
                  (active.group === node.group && node.kind === "group"));
              return (
                <line
                  key={node.id}
                  style={tint(node)}
                  x1={parent.x}
                  y1={parent.y}
                  x2={node.x}
                  y2={node.y}
                  className={node.kind}
                  opacity={lit ? 1 : active ? 0.16 : 0.54}
                />
              );
            })}
            {links.map(({ a, b, lit }) => (
              <path
                key={a.id + ":" + b.id}
                className="map-link"
                d={`M${a.x} ${a.y} q${(b.x - a.x) * 0.5 + (b.y - a.y) * 0.18} ${(b.y - a.y) * 0.5 - (b.x - a.x) * 0.18} ${b.x - a.x} ${b.y - a.y}`}
                opacity={lit ? 1 : 0.45}
              />
            ))}
          </svg>
          {nodes.map((node, index) => {
            const game = node.kind === "game";
            const dim = matchFlags
              ? !matchFlags[index]
              : active &&
                active.kind !== "game" &&
                !game &&
                node.id !== active.id &&
                node.parent !== active.id &&
                node.id !== active.parent &&
                !related.has(node.id);
            return (
              <button
                type="button"
                key={node.id}
                data-node={node.id}
                className={`map-node ${node.kind}`}
                aria-label={node.name}
                title={node.name}
                aria-pressed={node.id === selected?.id}
                data-dim={dim || undefined}
                style={{
                  ...tint(node),
                  transform: `translate(${node.x}px, ${node.y}px) translate(-50%, -50%)`,
                }}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(undefined)}
                onFocus={(event) => {
                  if (!event.currentTarget.matches(":focus-visible")) return;
                  const px = node.x * scale + x;
                  const py = node.y * scale + y;
                  if (
                    Math.abs(px) > size.width / 2 - 85 ||
                    Math.abs(py) > size.height / 2 - 100 ||
                    scale < 0.6
                  )
                    setView({ x: -node.x, y: -node.y, scale: 1 });
                }}
              >
                <span className="map-label">{node.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="map-search map-surface">
        <Search size={16} aria-hidden />
        <input
          aria-label={t.projects.searchFeatures}
          placeholder={t.projects.searchFeatures}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) focus(matches[0]);
          }}
        />
        {query && (
          <button
            className="map-icon"
            aria-label={t.projects.clearSearch}
            onClick={() => setQuery("")}
          >
            <X size={15} />
          </button>
        )}
        {term && (
          <div className="map-results map-surface">
            {matches.length === 0 && <p role="status">{t.projects.noFeatures}</p>}
            {matches.map((node) => (
              <button key={node.id} style={tint(node)} onClick={() => focus(node)}>
                <i />
                {node.name}
              </button>
            ))}
          </div>
        )}
      </div>
      {selected && (
        <aside
          aria-label={t.projects.featureDetails}
          className="map-detail map-surface"
          style={tint(selected)}
        >
          <header>
            <i />
            {selected.group}
            <button
              className="map-icon"
              aria-label={t.projects.closeDetails}
              onClick={closeDetails}
            >
              <X size={16} />
            </button>
          </header>
          {selected.kind === "feature" && <h2>{selected.name}</h2>}
          {selected.description && <p>{selected.description}</p>}
          {[
            {
              title: t.projects.features,
              items: nodes.filter((node) => node.parent === selected.id),
            },
            {
              title: t.projects.uses,
              items: map.links.filter((l) => l.from === selected.id).map((l) => byId.get(l.to)),
            },
            {
              title: t.projects.usedBy,
              items: map.links.filter((l) => l.to === selected.id).map((l) => byId.get(l.from)),
            },
          ].map(
            ({ title, items }) =>
              items.length > 0 && (
                <div key={title}>
                  <h3>{title}</h3>
                  {items.map(
                    (node) =>
                      node && (
                        <button key={node.id} onClick={() => focus(node)} style={tint(node)}>
                          <i />
                          {node.name}
                          <ArrowUpRight size={14} />
                        </button>
                      ),
                  )}
                </div>
              ),
          )}
        </aside>
      )}
      <div className="map-summary">
        {map.links.length > 0 && (
          <button
            type="button"
            className="map-connections map-surface"
            aria-pressed={connections}
            onClick={() => setConnections(!connections)}
            title={t.projects.showConnections}
          >
            <Network size={15} /> {t.projects.connections} <span />
          </button>
        )}
        <span>
          {t.projects.featureCount(map.features.length, t.tag)} ·{" "}
          {t.projects.groupCount(layout.groups, t.tag)}
        </span>
      </div>
      <div className="map-zoom map-surface">
        <button
          className="map-icon"
          title={t.projects.zoomOut}
          aria-label={t.projects.zoomOut}
          onClick={() => zoom(1 / 1.2)}
        >
          <Minus size={16} />
        </button>
        <output aria-label={t.projects.zoomLevel}>
          {t.projects.percent(Math.round(scale * 100))}
        </output>
        <button
          className="map-icon"
          title={t.projects.zoomIn}
          aria-label={t.projects.zoomIn}
          onClick={() => zoom(1.2)}
        >
          <Plus size={16} />
        </button>
        <button
          className="map-icon"
          title={t.projects.fitMap}
          aria-label={t.projects.fitMap}
          onClick={closeDetails}
        >
          <Maximize size={16} />
        </button>
      </div>
    </div>
  );
}
