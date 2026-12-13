import type { GameMap } from "@hephaistos/contracts";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationNodeDatum,
} from "d3-force";
import type { GraphNode, Point } from "./featureGraph.ts";

type Particle = SimulationNodeDatum & Point & { home: GraphNode };

const verticalScale = 1.8;
const radius = { game: 108, group: 88, feature: 76 };

export function createFeatureMotion(
  nodes: readonly GraphNode[],
  onFrame: (points: ReadonlyMap<string, Point>) => void,
  connections: GameMap["links"] = [],
) {
  const particles: Particle[] = nodes.map((home) => ({
    home,
    x: home.x,
    y: home.y * verticalScale,
  }));
  const byId = new Map(particles.map((node) => [node.home.id, node]));
  const links = particles.flatMap((target) => {
    const source = target.home.parent && byId.get(target.home.parent);
    if (!source) return [];
    const length = Math.hypot(source.x - target.x, source.y - target.y);
    return [{ source, target, length }];
  });
  const peers = connections.flatMap(({ from, to }) => {
    const source = byId.get(from);
    const target = byId.get(to);
    return source && target ? [{ source, target }] : [];
  });
  let dragged: Particle | undefined;

  const simulation = forceSimulation(particles)
    .alphaDecay(0.055)
    .velocityDecay(0.32)
    .force("x", forceX<Particle>((d) => d.home.x).strength(0.022))
    .force("y", forceY<Particle>((d) => d.home.y * verticalScale).strength(0.022))
    .force(
      "connections",
      forceLink<Particle, (typeof peers)[number]>(peers).distance(200).strength(0.026),
    )
    .force("repel", forceManyBody().strength(-600).distanceMin(80).distanceMax(520))
    .force(
      "branches",
      forceLink<Particle, (typeof links)[number]>(links)
        .distance((link) =>
          link.target.home.kind === "group" ? link.length * 0.84 : Math.min(205, link.length * 0.7),
        )
        .strength(0.18),
    )
    .force(
      "labels",
      forceCollide<Particle>((d) => radius[d.home.kind]),
    )
    .on("tick", () => {
      const points = new Map<string, Point>();
      for (const node of particles) {
        points.set(node.home.id, { x: node.x, y: node.y / verticalScale });
      }
      onFrame(points);
    });

  function release() {
    if (!dragged) return;
    dragged.fx = dragged.fy = null;
    dragged = undefined;
    simulation.alphaTarget(0);
  }

  return {
    drag(id: string, point: Point) {
      const node = byId.get(id);
      if (!node) return;
      if (dragged !== node) release();
      dragged = node;
      node.x = node.fx = point.x;
      node.y = node.fy = point.y * verticalScale;
      simulation.alpha(Math.max(simulation.alpha(), 0.5)).alphaTarget(0.5).restart();
    },
    release,
    stop() {
      simulation.stop();
    },
  };
}
