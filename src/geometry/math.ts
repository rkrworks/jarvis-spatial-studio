import type { Vec2, Vec3 } from '../types/spatial';

export function v3Dist(a: Vec3, b: Vec3): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  return Math.hypot(dx, dy, dz);
}

export function v3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function v3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function v3Scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function v3Dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function v3Cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function v3Len(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function v3Normalize(a: Vec3): Vec3 {
  const len = v3Len(a);
  if (len < 1e-9) return [0, 0, 0];
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function v3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Angle in degrees formed at vertex `b` by rays b->a and b->c. */
export function angleBetweenPointsDeg(a: Vec3, b: Vec3, c: Vec3): number {
  const u = v3Normalize(v3Sub(a, b));
  const v = v3Normalize(v3Sub(c, b));
  if (v3Len(u) < 1e-9 || v3Len(v) < 1e-9) return 0;
  const cos = clamp(v3Dot(u, v), -1, 1);
  return radToDeg(Math.acos(cos));
}

/** Angle in degrees between two direction vectors (or face normals). */
export function angleBetweenVectorsDeg(u: Vec3, v: Vec3): number {
  const un = v3Normalize(u);
  const vn = v3Normalize(v);
  if (v3Len(un) < 1e-9 || v3Len(vn) < 1e-9) return 0;
  return radToDeg(Math.acos(clamp(v3Dot(un, vn), -1, 1)));
}

/** Distance from point p to finite segment ab, plus closest point. */
export function closestPointOnSegment(p: Vec3, a: Vec3, b: Vec3): { point: Vec3; distance: number; t: number } {
  const ab = v3Sub(b, a);
  const lenSq = v3Dot(ab, ab);
  const t = lenSq < 1e-12 ? 0 : clamp(v3Dot(v3Sub(p, a), ab) / lenSq, 0, 1);
  const point = v3Add(a, v3Scale(ab, t));
  return { point, distance: v3Dist(p, point), t };
}

/** Total polyline length (optionally closed). */
export function polylineLength(points: ReadonlyArray<Vec3>, closed = false): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += v3Dist(points[i - 1], points[i]);
  }
  if (closed && points.length > 2) {
    total += v3Dist(points[points.length - 1], points[0]);
  }
  return total;
}

/** Shoelace area for a 2D polygon (always non-negative). */
export function polygonArea2D(points: ReadonlyArray<Vec2>): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

/** Perimeter for a closed 2D polygon. */
export function polygonPerimeter2D(points: ReadonlyArray<Vec2>): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
}

/** Moving-average Laplacian smoothing preserving endpoints (unless closed). */
export function smoothStroke3D(points: ReadonlyArray<Vec3>, iterations = 2, factor = 0.45, closed = false): Vec3[] {
  if (points.length < 3) return points.map((p) => [p[0], p[1], p[2]]);
  let current: Vec3[] = points.map((p) => [p[0], p[1], p[2]]);
  for (let it = 0; it < iterations; it++) {
    const next: Vec3[] = current.map((p) => [p[0], p[1], p[2]]);
    const n = current.length;
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const prev = current[(i - 1 + n) % n];
      const curr = current[i];
      const nxt = current[(i + 1) % n];
      const avg: Vec3 = [
        (prev[0] + nxt[0]) * 0.5,
        (prev[1] + nxt[1]) * 0.5,
        (prev[2] + nxt[2]) * 0.5,
      ];
      next[i] = v3Lerp(curr, avg, factor);
    }
    current = next;
  }
  return current;
}

/** Simplify consecutive points closer than minDistance. */
export function decimateStroke3D(points: ReadonlyArray<Vec3>, minDistance = 0.015): Vec3[] {
  if (points.length <= 2) return points.map((p) => [p[0], p[1], p[2]]);
  const out: Vec3[] = [[points[0][0], points[0][1], points[0][2]]];
  for (let i = 1; i < points.length - 1; i++) {
    if (v3Dist(out[out.length - 1], points[i]) >= minDistance) {
      out.push([points[i][0], points[i][1], points[i][2]]);
    }
  }
  const last = points[points.length - 1];
  if (v3Dist(out[out.length - 1], last) > 1e-4) {
    out.push([last[0], last[1], last[2]]);
  }
  return out;
}

/** Uniform Catmull-Rom interpolation along a 3D polyline. */
export function interpolateCatmullRom3D(
  points: ReadonlyArray<Vec3>,
  subdivisionsPerSegment = 6,
  closed = false,
): Vec3[] {
  const n = points.length;
  if (n < 3) return points.map((p) => [p[0], p[1], p[2]]);
  const out: Vec3[] = [];
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const p0 = points[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[closed ? (i + 2) % n : Math.min(n - 1, i + 2)];
    for (let step = 0; step < subdivisionsPerSegment; step++) {
      const t = step / subdivisionsPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      const z =
        0.5 *
        (2 * p1[2] +
          (-p0[2] + p2[2]) * t +
          (2 * p0[2] - 5 * p1[2] + 4 * p2[2] - p3[2]) * t2 +
          (-p0[2] + 3 * p1[2] - 3 * p2[2] + p3[2]) * t3);
      out.push([x, y, z]);
    }
  }
  if (!closed) {
    out.push([points[n - 1][0], points[n - 1][1], points[n - 1][2]]);
  }
  return out;
}

/** Snap scalar value to grid increment. */
export function snapScalar(val: number, step: number): number {
  if (step <= 0) return val;
  return Math.round(val / step) * step;
}

/** Snap Vec3 to grid increment. */
export function snapVec3(v: Vec3, step: number): Vec3 {
  return [snapScalar(v[0], step), snapScalar(v[1], step), snapScalar(v[2], step)];
}

/** Project a 3D point onto a 2D plane basis. */
export function projectPointToPlane2D(p: Vec3, plane: 'xz' | 'xy' | 'yz'): Vec2 {
  if (plane === 'xy') return [p[0], p[1]];
  if (plane === 'yz') return [p[2], p[1]];
  return [p[0], -p[2]];
}

/** Unproject a 2D profile point back to 3D on the given plane with offset. */
export function unprojectPointFromPlane2D(uv: Vec2, plane: 'xz' | 'xy' | 'yz', offset = 0): Vec3 {
  if (plane === 'xy') return [uv[0], uv[1], offset];
  if (plane === 'yz') return [offset, uv[1], uv[0]];
  return [uv[0], offset, -uv[1]];
}
