import type { GameMap, Project } from "@hephaistos/contracts";
import {
  Activity,
  ArrowUpRight,
  BadgeCheck,
  Box,
  ChartNoAxesCombined,
  Coins,
  Crown,
  Database,
  Gamepad2,
  Gem,
  Gift,
  Globe2,
  Hand,
  Hash,
  Heart,
  Joystick,
  Layers,
  Maximize,
  Minus,
  Monitor,
  MousePointerClick,
  Network,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Trophy,
  Users,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ProjectMark } from "../ProjectMark.tsx";
import {
  branch,
  layoutFeatures,
  zoomAt,
  type Camera,
  type GraphNode,
  type Point,
} from "./featureGraph.ts";

const icons: [RegExp, LucideIcon][] = [
  [/per tap|amount|points/i, Plus],
  [/tap|click/i, MousePointerClick],
  [/animat|effect/i, WandSparkles],
  [/save|profile/i, Database],
  [/protect|safe/i, ShieldCheck],
  [/reward|gift/i, Gift],
  [/econom|coin|currenc/i, Coins],
  [/purchas|shop|store/i, ShoppingBag],
  [/gameplay/i, Joystick],
  [/progress|level/i, ChartNoAxesCombined],
  [/interface|display|screen/i, Monitor],
  [/start|score|count/i, Hash],
  [/world|zone|area/i, Globe2],
  [/pet|health/i, Heart],
  [/team|friend|social/i, Users],
  [/unlock|achiev/i, Trophy],
  [/rank|leader/i, Crown],
  [/badge|quest/i, BadgeCheck],
  [/inventory|item/i, Box],
  [/boost|power/i, Sparkles],
  [/collect|gem/i, Gem],
  [/speed|move/i, Activity],
  [/interact/i, Hand],
];

function symbol(node: GraphNode) {
  return (
    icons.find(([pattern]) => pattern.test(node.name))?.[1] ??
    (node.kind === "group" ? Layers : Star)
  );
}

const colors = [
  "#ffb74f",
  "#5ddcc7",
  "#75acff",
  "#f781af",
  "#c895ff",
  "#fc8760",
  "#a9de6c",
  "#66d9fb",
];
function tint(node: GraphNode): CSSProperties & { "--node": string } {
  return { "--node": colors[node.color % colors.length] ?? "#b399ff" };
}

function nodeButton(target: EventTarget) {
  return target instanceof Element ? target.closest("button") : null;
}

function plural(count: number, label: string) {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

type Drag = {
  start: Point;
  camera: Camera;
  node?: GraphNode;
  moved: boolean;
};

export function FeatureMap({ project, map }: { project: Project; map: GameMap }) {
  const layout = layoutFeatures(map.features, project.name);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 1280, height: 710 });
  const [view, setView] = useState<Camera>();
  const [positions, setPositions] = useState(new Map<string, Point>());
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

  const nodes = layout.nodes.map((node) => ({ ...node, ...positions.get(node.id) }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const selected = selection ? byId.get(selection) : undefined;
  const active = (hover && byId.get(hover)) || selected;
  const related = new Set<string>();
  const links = map.links.flatMap(({ from, to }) => {
    const a = byId.get(from);
    const b = byId.get(to);
    if (!a || !b) return [];
    const lit = active?.id === from || active?.id === to;
    if (lit) related.add(active?.id === from ? to : from);
    return connections || lit ? [{ a, b, lit }] : [];
  });
  const term = query.trim().toLowerCase();
  const matches = term
    ? nodes.filter((n) => n.kind !== "game" && n.name.toLowerCase().includes(term))
    : [];
  const inset = selected ? 296 : 0;
  const fitScale = (panel: number) =>
    Math.min(
      1.1,
      Math.max(1, size.width - panel - 48) / layout.width,
      Math.max(1, size.height - 142) / layout.height,
    );
  const fit = fitScale(inset);
  const camera = view ?? {
    scale: fit,
    x: -layout.center.x * fit - inset / 2,
    y: -layout.center.y * fit,
  };
  const { scale, x, y } = camera;
  function closeDetails() {
    setView(undefined);
    setSelection(undefined);
    setQuery("");
  }
  function reset() {
    closeDetails();
    setPositions(new Map());
  }
  function focus(node: GraphNode) {
    if (node.kind === "game") return reset();
    setSelection(node.id);
    setHover(undefined);
    setQuery("");
    const showAll = fitScale(296) >= 0.72;
    setView(showAll && !positions.size ? undefined : { x: -node.x - 148, y: -node.y, scale: 1 });
  }
  function zoom(factor: number, point: Point = { x: 0, y: 0 }) {
    setView(zoomAt(camera, point, Math.min(3, Math.max(Math.min(fit, 0.35), scale * factor))));
  }
  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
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
    if (!d || !event.buttons) return;
    const dx = event.clientX - d.start.x;
    const dy = event.clientY - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    const node = d.node;
    if (node) {
      const point = { x: node.x + dx / d.camera.scale, y: node.y + dy / d.camera.scale };
      setPositions((old) => new Map(old).set(node.id, point));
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
        onPointerCancel={() => {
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
                <path
                  key={node.id}
                  style={tint(node)}
                  d={branch(parent, node)}
                  className={node.kind}
                  opacity={lit ? 1 : active ? 0.16 : 0.64}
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
          {nodes.map((node) => {
            const game = node.kind === "game";
            const Icon = game ? Gamepad2 : symbol(node);
            const dim = term
              ? !matches.includes(node)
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
                style={{ ...tint(node), left: node.x, top: node.y }}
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
                <span className="map-orb">
                  {game && project.icon.kind !== "automatic" ? (
                    <ProjectMark project={project} size={32} />
                  ) : (
                    <Icon
                      aria-hidden
                      size={game ? 32 : node.kind === "group" ? 23 : 16}
                      strokeWidth={2.2}
                    />
                  )}
                </span>
                <span className="map-label">
                  {node.name}
                  {game && (
                    <small>
                      {plural(map.features.length, "feature")} · {plural(layout.groups, "group")}
                    </small>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="map-search map-surface">
        <Search size={16} aria-hidden />
        <input
          aria-label="Search features"
          placeholder="Search features"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && matches[0]) focus(matches[0]);
          }}
        />
        {query && (
          <button className="map-icon" aria-label="Clear search" onClick={() => setQuery("")}>
            <X size={15} />
          </button>
        )}
        {term && (
          <div className="map-results map-surface">
            {matches.length === 0 && <p role="status">No matching features</p>}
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
          aria-label="Feature details"
          className="map-detail map-surface"
          style={tint(selected)}
        >
          <header>
            <i />
            {selected.group}
            <button className="map-icon" aria-label="Close details" onClick={closeDetails}>
              <X size={16} />
            </button>
          </header>
          {selected.kind === "feature" && <h2>{selected.name}</h2>}
          {selected.description && <p>{selected.description}</p>}
          {[
            { title: "Features", items: nodes.filter((node) => node.parent === selected.id) },
            {
              title: "Uses",
              items: map.links.filter((l) => l.from === selected.id).map((l) => byId.get(l.to)),
            },
            {
              title: "Used by",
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
      {map.links.length > 0 && (
        <button
          type="button"
          className="map-connections map-surface"
          aria-pressed={connections}
          onClick={() => setConnections(!connections)}
          title="Show all feature connections"
        >
          <Network size={15} /> Connections <span />
        </button>
      )}
      <div className="map-zoom map-surface">
        <button
          className="map-icon"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => zoom(1 / 1.2)}
        >
          <Minus size={16} />
        </button>
        <output aria-label="Zoom level">{Math.round(scale * 100)}%</output>
        <button className="map-icon" title="Zoom in" aria-label="Zoom in" onClick={() => zoom(1.2)}>
          <Plus size={16} />
        </button>
        <button className="map-icon" title="Fit map" aria-label="Fit map" onClick={reset}>
          <Maximize size={16} />
        </button>
      </div>
    </div>
  );
}
