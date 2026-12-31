import type { Vec2 } from '../types/spatial';

/**
 * Pure 2D CAD Sketch Engine (Features 1 & 2).
 * Supports line, rectangle, circle, arc, exact intersections (line-line, line-circle, circle-circle),
 * endpoint/midpoint/centre/intersection snaps, and segment trimming.
 */

export type SketchEntity =
  | { id: string; kind: 'line'; a: Vec2; b: Vec2 }
  | { id: string; kind: 'circle'; center: Vec2; radius: number }
  | { id: string; kind: 'arc'; center: Vec2; radius: number; startAngle: number; endAngle: number };

export type SketchToolKind = 'line' | 'rect' | 'circle' | 'arc' | 'trim';

export interface SketchSnapPoint {
  point: Vec2;
  kind: 'endpoint' | 'midpoint' | 'centre' | 'intersection';
}

export function dist2(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** Expand a corner-to-corner rectangle into 4 connected line entities. */
export function makeRectLines(a: Vec2, b: Vec2, idPrefix: string): SketchEntity[] {
  const c: Vec2 = [b[0], a[1]];
  const d: Vec2 = [a[0], b[1]];
  return [
    { id: `${idPrefix}_1`, kind: 'line', a: [...a], b: c },
    { id: `${idPrefix}_2`, kind: 'line', a: c, b: [...b] },
    { id: `${idPrefix}_3`, kind: 'line', a: [...b], b: d },
    { id: `${idPrefix}_4`, kind: 'line', a: d, b: [...a] },
  ];
}

/** Line segment - line segment exact intersection. */
export function intersectLineLine(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const s: Vec2 = [d[0] - c[0], d[1] - c[1]];
  const denom = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(denom) < 1e-9) return null;
  const qp: Vec2 = [c[0] - a[0], c[1] - a[1]];
  const t = (qp[0] * s[1] - qp[1] * s[0]) / denom;
  const u = (qp[0] * r[1] - qp[1] * r[0]) / denom;
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    return [a[0] + t * r[0], a[1] + t * r[1]];
  }
  return null;
}

/** Line segment - circle exact intersections. */
export function intersectLineCircle(a: Vec2, b: Vec2, center: Vec2, radius: number): Vec2[] {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const f: Vec2 = [a[0] - center[0], a[1] - center[1]];
  const A = d[0] * d[0] + d[1] * d[1];
  if (A < 1e-12) return [];
  const B = 2 * (f[0] * d[0] + f[1] * d[1]);
  const C = f[0] * f[0] + f[1] * f[1] - radius * radius;
  const disc = B * B - 4 * A * C;
  if (disc < -1e-9) return [];
  const sqrtD = Math.sqrt(Math.max(0, disc));
  const out: Vec2[] = [];
  for (const t of [(-B - sqrtD) / (2 * A), (-B + sqrtD) / (2 * A)]) {
    if (t >= -1e-6 && t <= 1 + 1e-6) {
      out.push([a[0] + t * d[0], a[1] + t * d[1]]);
    }
  }
  return out;
}

/** Circle - circle exact intersections. */
export function intersectCircleCircle(c1: Vec2, r1: number, c2: Vec2, r2: number): Vec2[] {
  const d = dist2(c1, c2);
  if (d < 1e-9 || d > r1 + r2 + 1e-9 || d < Math.abs(r1 - r2) - 1e-9) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const hSq = Math.max(0, r1 * r1 - a * a);
  const h = Math.sqrt(hSq);
  const mx = c1[0] + (a * (c2[0] - c1[0])) / d;
  const my = c1[1] + (a * (c2[1] - c1[1])) / d;
  if (h < 1e-7) return [[mx, my]];
  const rx = (-(c2[1] - c1[1]) * h) / d;
  const ry = ((c2[0] - c1[0]) * h) / d;
  return [
    [mx + rx, my + ry],
    [mx - rx, my - ry],
  ];
}

export function collectSketchIntersections(entities: ReadonlyArray<SketchEntity>): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < entities.length; i++) {
    const e1 = entities[i];
    for (let j = i + 1; j < entities.length; j++) {
      const e2 = entities[j];
      if (e1.kind === 'line' && e2.kind === 'line') {
        const p = intersectLineLine(e1.a, e1.b, e2.a, e2.b);
        if (p) pts.push(p);
      } else if (e1.kind === 'line' && e2.kind === 'circle') {
        pts.push(...intersectLineCircle(e1.a, e1.b, e2.center, e2.radius));
      } else if (e1.kind === 'circle' && e2.kind === 'line') {
        pts.push(...intersectLineCircle(e2.a, e2.b, e1.center, e1.radius));
      } else if (e1.kind === 'circle' && e2.kind === 'circle') {
        pts.push(...intersectCircleCircle(e1.center, e1.radius, e2.center, e2.radius));
      }
    }
  }
  return pts;
}

/** Find nearest endpoint, midpoint, centre, or intersection snap point in 2D sketch space. */
export function resolveSketchSnap(
  cursor: Vec2,
  entities: ReadonlyArray<SketchEntity>,
  threshold = 1.5,
  flags: { endpoint: boolean; midpoint: boolean; centre: boolean; intersection: boolean } = {
    endpoint: true,
    midpoint: true,
    centre: true,
    intersection: true,
  },
): SketchSnapPoint | null {
  let best: SketchSnapPoint | null = null;
  let bestDist = threshold;

  const check = (point: Vec2, kind: SketchSnapPoint['kind']) => {
    const d = dist2(cursor, point);
    if (d < bestDist) {
      bestDist = d;
      best = { point, kind };
    }
  };

  for (const e of entities) {
    if (e.kind === 'line') {
      if (flags.endpoint) {
        check(e.a, 'endpoint');
        check(e.b, 'endpoint');
      }
      if (flags.midpoint) {
        check([(e.a[0] + e.b[0]) * 0.5, (e.a[1] + e.b[1]) * 0.5], 'midpoint');
      }
    } else if (e.kind === 'circle' || e.kind === 'arc') {
      if (flags.centre) check(e.center, 'centre');
    }
  }

  if (flags.intersection) {
    for (const ip of collectSketchIntersections(entities)) {
      check(ip, 'intersection');
    }
  }

  return best;
}

/** Trim a line segment at its intersections nearest to `clickPoint`, keeping the non-clicked span(s). */
export function trimLineEntity(
  targetId: string,
  clickPoint: Vec2,
  entities: ReadonlyArray<SketchEntity>,
): SketchEntity[] {
  const target = entities.find((e) => e.id === targetId && e.kind === 'line');
  if (!target || target.kind !== 'line') return [...entities];

  const len = dist2(target.a, target.b);
  if (len < 1e-6) return entities.filter((e) => e.id !== targetId);

  const dx = target.b[0] - target.a[0];
  const dy = target.b[1] - target.a[1];
  const toT = (p: Vec2) => ((p[0] - target.a[0]) * dx + (p[1] - target.a[1]) * dy) / (len * len);

  const tVals: number[] = [0, 1];
  for (const other of entities) {
    if (other.id === targetId) continue;
    let hits: Vec2[] = [];
    if (other.kind === 'line') {
      const p = intersectLineLine(target.a, target.b, other.a, other.b);
      if (p) hits = [p];
    } else if (other.kind === 'circle') {
      hits = intersectLineCircle(target.a, target.b, other.center, other.radius);
    }
    for (const h of hits) {
      const t = toT(h);
      if (t > 1e-4 && t < 1 - 1e-4) tVals.push(t);
    }
  }

  tVals.sort((u, v) => u - v);
  if (tVals.length <= 2) {
    // No interior intersection -> remove whole segment
    return entities.filter((e) => e.id !== targetId);
  }

  const clickT = Math.max(0, Math.min(1, toT(clickPoint)));
  const ptAt = (t: number): Vec2 => [target.a[0] + dx * t, target.a[1] + dy * t];

  const replacements: SketchEntity[] = [];
  for (let i = 0; i < tVals.length - 1; i++) {
    const t0 = tVals[i];
    const t1 = tVals[i + 1];
    // Skip the sub-segment containing the click!
    if (clickT >= t0 && clickT <= t1) continue;
    replacements.push({
      id: `${target.id}_tr_${i}`,
      kind: 'line',
      a: ptAt(t0),
      b: ptAt(t1),
    });
  }

  return entities.flatMap((e) => (e.id === targetId ? replacements : [e]));
}
