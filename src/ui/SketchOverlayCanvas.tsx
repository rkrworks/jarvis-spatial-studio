import { useRef, useState } from 'react';
import {
  dist2,
  makeRectLines,
  resolveSketchSnap,
  trimLineEntity,
  type SketchEntity,
} from '../sketch/sketchEngine';
import { useCadStore } from '../scene/cadStore';
import type { Vec2 } from '../types/spatial';

const SCALE_PX_PER_MM = 2.6;

/**
 * Interactive 2D CAD Sketch overlay (Features 1 & 2).
 * Supports Line, Rectangle, Circle, Arc, Trim, real endpoint/midpoint/centre/intersection snaps,
 * and live typed length & angle preview next to the cursor!
 */
export function SketchOverlayCanvas() {
  const sketchActive = useCadStore((s) => s.sketchActive);
  const sketchTool = useCadStore((s) => s.sketchTool);
  const sketchPlane = useCadStore((s) => s.sketchPlane);
  const entities = useCadStore((s) => s.sketchEntities);
  const setEntities = useCadStore((s) => s.setSketchEntities);
  const snapFlags = useCadStore((s) => s.snapFlags);
  const typedLength = useCadStore((s) => s.typedLength);
  const typedAngle = useCadStore((s) => s.typedAngle);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [startPt, setStartPt] = useState<Vec2 | null>(null);
  const [cursorMm, setCursorMm] = useState<Vec2>([0, 0]);
  const [snapKind, setSnapKind] = useState<string | null>(null);
  const seqRef = useRef(1);

  if (!sketchActive) return null;

  const toMm = (e: React.MouseEvent): Vec2 => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = (e.clientX - rect.left - rect.width / 2) / SCALE_PX_PER_MM;
    const y = -(e.clientY - rect.top - rect.height / 2) / SCALE_PX_PER_MM;
    return [x, y];
  };

  const toPx = (p: Vec2): Vec2 => {
    const w = svgRef.current?.clientWidth ?? 800;
    const h = svgRef.current?.clientHeight ?? 600;
    return [w / 2 + p[0] * SCALE_PX_PER_MM, h / 2 - p[1] * SCALE_PX_PER_MM];
  };

  const applySnapsAndTyped = (raw: Vec2): { pt: Vec2; kind: string | null } => {
    const snap = resolveSketchSnap(raw, entities, 4.5, snapFlags);
    let pt: Vec2 = snap ? snap.point : raw;
    if (!snap && snapFlags.grid) {
      pt = [Math.round(raw[0] / 5) * 5, Math.round(raw[1] / 5) * 5];
    }
    // Apply typed length / angle constraints when drawing from a start point
    if (startPt && (typedLength.trim() || typedAngle.trim())) {
      const dx = pt[0] - startPt[0];
      const dy = pt[1] - startPt[1];
      const len = Number(typedLength) > 0 ? Number(typedLength) : Math.hypot(dx, dy);
      const ang =
        typedAngle.trim() !== '' && Number.isFinite(Number(typedAngle))
          ? (Number(typedAngle) * Math.PI) / 180
          : Math.atan2(dy, dx);
      pt = [startPt[0] + Math.cos(ang) * len, startPt[1] + Math.sin(ang) * len];
    }
    return { pt, kind: snap?.kind ?? null };
  };

  const handleMove = (e: React.PointerEvent) => {
    const { pt, kind } = applySnapsAndTyped(toMm(e));
    setCursorMm(pt);
    setSnapKind(kind);
  };

  const handleClick = (e: React.MouseEvent) => {
    const { pt } = applySnapsAndTyped(toMm(e));

    if (sketchTool === 'trim') {
      // Find closest line segment and trim between its intersections
      let bestId: string | null = null;
      let bestD = 8;
      for (const ent of entities) {
        if (ent.kind !== 'line') continue;
        const l2 = (ent.b[0] - ent.a[0]) ** 2 + (ent.b[1] - ent.a[1]) ** 2;
        const t = l2 < 1e-6 ? 0 : Math.max(0, Math.min(1, ((pt[0] - ent.a[0]) * (ent.b[0] - ent.a[0]) + (pt[1] - ent.a[1]) * (ent.b[1] - ent.a[1])) / l2));
        const px = ent.a[0] + t * (ent.b[0] - ent.a[0]);
        const py = ent.a[1] + t * (ent.b[1] - ent.a[1]);
        const d = Math.hypot(pt[0] - px, pt[1] - py);
        if (d < bestD) {
          bestD = d;
          bestId = ent.id;
        }
      }
      if (bestId) {
        setEntities(trimLineEntity(bestId, pt, entities));
      }
      return;
    }

    if (!startPt) {
      setStartPt(pt);
      return;
    }

    const id = `sk_${seqRef.current++}`;
    let additions: SketchEntity[] = [];
    if (sketchTool === 'line') {
      additions = [{ id, kind: 'line', a: startPt, b: pt }];
    } else if (sketchTool === 'rect') {
      additions = makeRectLines(startPt, pt, id);
    } else if (sketchTool === 'circle') {
      additions = [{ id, kind: 'circle', center: startPt, radius: Math.max(1, dist2(startPt, pt)) }];
    } else if (sketchTool === 'arc') {
      const r = Math.max(1, dist2(startPt, pt));
      const a0 = Math.atan2(pt[1] - startPt[1], pt[0] - startPt[0]);
      additions = [{ id, kind: 'arc', center: startPt, radius: r, startAngle: a0, endAngle: a0 + Math.PI * 0.75 }];
    }
    setEntities([...entities, ...additions]);
    setStartPt(null);
  };

  const w = svgRef.current?.clientWidth ?? 800;
  const h = svgRef.current?.clientHeight ?? 600;
  const cx = w / 2;
  const cy = h / 2;
  const liveLen = startPt ? dist2(startPt, cursorMm) : 0;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 14,
        background: 'rgba(217, 221, 225, 0.25)',
        cursor: 'crosshair',
      }}
    >
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        onPointerMove={handleMove}
        onClick={handleClick}
        style={{ display: 'block' }}
        aria-label={`2D Sketch plane ${sketchPlane}`}
      >
        {/* Origin crosshair */}
        <line x1={0} y1={cy} x2={w} y2={cy} stroke="rgba(22,104,197,0.35)" strokeWidth={1} />
        <line x1={cx} y1={0} x2={cx} y2={h} stroke="rgba(22,104,197,0.35)" strokeWidth={1} />

        {/* Existing entities */}
        {entities.map((ent) => {
          if (ent.kind === 'line') {
            const p1 = toPx(ent.a);
            const p2 = toPx(ent.b);
            return <line key={ent.id} x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} stroke="#1668C5" strokeWidth={2} />;
          }
          if (ent.kind === 'circle') {
            const c = toPx(ent.center);
            return <circle key={ent.id} cx={c[0]} cy={c[1]} r={ent.radius * SCALE_PX_PER_MM} fill="none" stroke="#1668C5" strokeWidth={2} />;
          }
          const c = toPx(ent.center);
          const sx = c[0] + Math.cos(ent.startAngle) * ent.radius * SCALE_PX_PER_MM;
          const sy = c[1] - Math.sin(ent.startAngle) * ent.radius * SCALE_PX_PER_MM;
          const ex = c[0] + Math.cos(ent.endAngle) * ent.radius * SCALE_PX_PER_MM;
          const ey = c[1] - Math.sin(ent.endAngle) * ent.radius * SCALE_PX_PER_MM;
          const d = `M ${sx} ${sy} A ${ent.radius * SCALE_PX_PER_MM} ${ent.radius * SCALE_PX_PER_MM} 0 0 0 ${ex} ${ey}`;
          return <path key={ent.id} d={d} fill="none" stroke="#1668C5" strokeWidth={2} />;
        })}

        {/* Live preview */}
        {startPt && sketchTool === 'line' && (() => {
          const p1 = toPx(startPt);
          const p2 = toPx(cursorMm);
          return <line x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} stroke="#E08A00" strokeWidth={1.8} strokeDasharray="5 3" />;
        })()}
        {startPt && sketchTool === 'rect' && (() => {
          const p1 = toPx(startPt);
          const p2 = toPx(cursorMm);
          return <rect x={Math.min(p1[0], p2[0])} y={Math.min(p1[1], p2[1])} width={Math.abs(p2[0] - p1[0])} height={Math.abs(p2[1] - p1[1])} fill="rgba(22,104,197,0.08)" stroke="#E08A00" strokeWidth={1.8} strokeDasharray="5 3" />;
        })()}
        {startPt && sketchTool === 'circle' && (() => {
          const c = toPx(startPt);
          return <circle cx={c[0]} cy={c[1]} r={liveLen * SCALE_PX_PER_MM} fill="rgba(22,104,197,0.08)" stroke="#E08A00" strokeWidth={1.8} strokeDasharray="5 3" />;
        })()}

        {/* Snap indicator */}
        {(() => {
          const cp = toPx(cursorMm);
          return (
            <g>
              <circle cx={cp[0]} cy={cp[1]} r={snapKind ? 5 : 3} fill="none" stroke={snapKind ? '#E08A00' : '#1F262D'} strokeWidth={1.6} />
              <text x={cp[0] + 10} y={cp[1] - 8} fontSize={11} fontFamily="IBM Plex Mono, monospace" fill="#1F262D">
                {snapKind ? `${snapKind} ` : ''}{startPt ? `${liveLen.toFixed(1)} mm` : `(${cursorMm[0].toFixed(0)}, ${cursorMm[1].toFixed(0)})`}
              </text>
            </g>
          );
        })()}
      </svg>
    </div>
  );
}
