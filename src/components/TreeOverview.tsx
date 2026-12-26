import { useEffect, useImperativeHandle, useMemo, useRef, type Ref, type RefObject } from 'react';
import { zoomTransform, type ZoomTransform } from 'd3-zoom';
import { CARD_H, CARD_W, type TreeLayout } from '../lib/layout';

export interface OverviewHandle {
  sync: (transform: ZoomTransform) => void;
}

interface Props {
  ref: Ref<OverviewHandle>;
  layout: TreeLayout;
  selectedId: string | null;
  homeId: string | null;
  viewport: RefObject<HTMLDivElement | null>;
  visibleArea: () => { left: number; top: number; width: number; height: number };
  center: (x: number, y: number) => void;
}

/** One path for all the cards, even on very large trees. Only the window moves during a pan. */
export function TreeOverview({ ref, layout, selectedId, homeId, viewport, visibleArea, center }: Props) {
  const frame = useRef<SVGRectElement>(null);
  const area = useRef<ReturnType<typeof visibleArea> | null>(null);
  const { minX, minY, width, height } = layout.bounds;
  const cards = useMemo(() => Object.values(layout.nodes)
    .map(({ x, y }) => `M${x} ${y}h${CARD_W}v${CARD_H}h-${CARD_W}Z`).join(''), [layout]);
  const links = useMemo(() => [...layout.links, ...layout.unions].map((line) => line.d).join(' '), [layout]);
  const current = layout.nodes[selectedId ?? homeId ?? ''];

  const sync = (t: ZoomTransform) => {
    const rect = frame.current;
    const box = area.current;
    if (!rect || !box) return;
    // Cap the frame at the map edges so all four sides stay visible at Fit.
    const x = Math.max(minX - 50, t.invertX(box.left));
    const y = Math.max(minY - 50, t.invertY(box.top));
    const right = Math.min(minX + width + 50, t.invertX(box.left + box.width));
    const bottom = Math.min(minY + height + 50, t.invertY(box.top + box.height));
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(Math.max(0, right - x)));
    rect.setAttribute('height', String(Math.max(0, bottom - y)));
  };
  useImperativeHandle(ref, () => ({ sync }));

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const measure = () => {
      area.current = visibleArea();
      sync(zoomTransform(el));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const panel = document.querySelector('.panel');
    if (panel) observer.observe(panel);
    measure();
    return () => observer.disconnect();
  }, [layout, selectedId, viewport, visibleArea]);

  const jump = (e: React.PointerEvent<SVGSVGElement>) => {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    center(Math.max(minX, Math.min(minX + width, point.x)), Math.max(minY, Math.min(minY + height, point.y)));
  };

  return (
    <svg
      className="tree-overview"
      aria-label="Tree overview. Drag to move around, or use the arrow keys to walk the tree."
      role="img"
      viewBox={`${minX - 80} ${minY - 80} ${width + 160} ${height + 160}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(e);
      }}
    >
      <path d={links} fill="none" stroke="var(--border-strong)" vectorEffect="non-scaling-stroke" />
      <path d={cards} fill="var(--link)" />
      {current && <rect x={current.x} y={current.y} width={CARD_W} height={CARD_H} fill="var(--accent)" />}
      <rect ref={frame} className="overview-window" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
