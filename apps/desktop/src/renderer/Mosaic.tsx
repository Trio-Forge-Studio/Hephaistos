import { useMessages } from "./i18n/runtime.ts";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  geometry,
  movePanel,
  panelIds,
  resize,
  type Divider,
  type Layout,
  type Zone,
} from "./mosaic.ts";
import "./mosaic.css";

type Props = {
  layout: Layout;
  active: string;
  focused: boolean;
  onLayout: (layout: Layout) => void;
  onActivate: (id: string) => void;
  onFocus: (id: string) => void;
  renderPanel: (id: string) => ReactNode;
};

function Separator({
  divider,
  layout,
  onLayout,
}: Pick<Props, "layout" | "onLayout"> & {
  divider: Divider;
}) {
  const t = useMessages().workspace;

  const offset = useRef(0);
  const vertical = divider.split.axis === "x";
  const { position, extent, min, max } = divider;
  const adjust = (px: number) => onLayout(resize(layout, divider, px));
  const percent = (px: number) => Math.round((px * 100) / extent);
  const distance = (event: PointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return vertical ? event.clientX - rect.left : event.clientY - rect.top;
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={t.resize}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={percent(position)}
      aria-valuemin={percent(min)}
      aria-valuemax={percent(max)}
      className="mosaic-divider"
      style={divider.rect}
      title={t.resizeHint}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        offset.current = distance(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          adjust(position + distance(event) - offset.current);
        }
      }}
      onDoubleClick={() => adjust(extent / 2)}
      onKeyDown={(event) => {
        const steps: Record<string, number> = {
          [vertical ? "ArrowLeft" : "ArrowUp"]: position - 16,
          [vertical ? "ArrowRight" : "ArrowDown"]: position + 16,
          Home: min,
          End: max,
        };
        const next = steps[event.key];
        if (next === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        adjust(next);
      }}
    />
  );
}

type Drag = { id: string; x: number; y: number; pointer: number };
type Drop = { id: string; zone: Zone };

function dropTarget(event: PointerEvent, drag: Drag): Drop | undefined {
  if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return undefined;
  const panel = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>(".mosaic-panel");
  const id = panel?.dataset.panelId;
  if (!panel || !id || id === drag.id || !event.currentTarget.contains(panel)) return undefined;
  const { left, top, width, height } = panel.getBoundingClientRect();
  const x = (event.clientX - left) / width;
  const y = (event.clientY - top) / height;
  const edge = Math.min(x, 1 - x, y, 1 - y);
  if (edge >= 0.24) return { id, zone: "swap" };
  if (edge === x) return { id, zone: "left" };
  if (edge === y) return { id, zone: "above" };
  return { id, zone: edge === 1 - x ? "right" : "below" };
}

function header(target: EventTarget) {
  if (!(target instanceof Element) || target.closest("button, a, input, summary, [role=button]"))
    return null;
  return target.closest(".thread-head");
}

export function Mosaic({
  layout,
  active,
  focused,
  onLayout,
  onActivate,
  onFocus,
  renderPanel,
}: Props) {
  const t = useMessages().workspace;

  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const drag = useRef<Drag | null>(null);
  const [drop, setDrop] = useState<Drop>();
  const ids = panelIds(layout);
  const multiple = ids.length > 1;
  const grid = geometry(focused ? active : layout, size.width, size.height);

  useLayoutEffect(() => {
    const element = viewport.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!focused)
      viewport.current
        ?.querySelector(`[data-panel-id="${CSS.escape(active)}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, focused]);

  function cancel() {
    drag.current = null;
    setDrop(undefined);
  }

  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (drag.current) cancel();
    else if (focused && !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]'))
      onFocus(active);
  });
  useEffect(() => {
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);

  return (
    <div className="mosaic" ref={viewport}>
      <div
        className="mosaic-canvas"
        data-tiled={multiple && !focused}
        style={grid.size}
        onPointerMove={(event) => {
          if (drag.current?.pointer !== event.pointerId) return;
          const target = dropTarget(event, drag.current);
          if (target?.id !== drop?.id || target?.zone !== drop?.zone) setDrop(target);
        }}
        onPointerUp={(event) => {
          if (drag.current?.pointer !== event.pointerId) return;
          const target = dropTarget(event, drag.current);
          if (target) onLayout(movePanel(layout, drag.current.id, target.id, target.zone));
          cancel();
        }}
        onLostPointerCapture={cancel}
      >
        {ids.map((id) => (
          <div
            key={id}
            className="mosaic-panel"
            data-panel-id={id}
            data-active={id === active}
            hidden={!grid.panels.has(id)}
            style={grid.panels.get(id)}
            onFocusCapture={() => {
              if (id !== active) onActivate(id);
            }}
            onPointerDownCapture={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              if (id !== active) onActivate(id);
              const handle = header(event.target);
              if (handle && multiple && !focused) {
                handle.setPointerCapture(event.pointerId);
                drag.current = { id, x: event.clientX, y: event.clientY, pointer: event.pointerId };
              }
            }}
            onDoubleClick={(event) => {
              if (multiple && header(event.target)) onFocus(id);
            }}
          >
            {renderPanel(id)}
            {drop?.id === id && (
              <div className="mosaic-drop" data-zone={drop.zone}>
                <span>{t.move[drop.zone]}</span>
              </div>
            )}
          </div>
        ))}
        {grid.dividers.map((divider) => (
          <Separator key={divider.key} layout={layout} divider={divider} onLayout={onLayout} />
        ))}
      </div>
    </div>
  );
}
