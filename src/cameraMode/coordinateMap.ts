/**
 * Single source of truth for mapping between:
 *  - Video / detection buffer space: [0..videoW, 0..videoH] (unmirrored raw frame)
 *  - MediaPipe normalized fingertip space: [0..1, 0..1] (already mirrored when `mirror === true`)
 *  - Displayed viewport canvas pixels: [0..canvasW, 0..canvasH] (respects `cover` / `contain` + aspect ratio)
 */
export interface Pt2 {
  x: number;
  y: number;
}

export type VideoFitMode = 'cover' | 'contain';

export interface VideoDisplayRect {
  /** Left offset of the rendered video frame in displayed canvas pixels (negative when cropped in `cover`). */
  offsetX: number;
  offsetY: number;
  /** Rendered width and height of the full video frame in displayed canvas pixels. */
  renderW: number;
  renderH: number;
  videoW: number;
  videoH: number;
  canvasW: number;
  canvasH: number;
  fit: VideoFitMode;
  mirror: boolean;
}

export function computeVideoDisplayRect(
  videoW: number,
  videoH: number,
  canvasW: number,
  canvasH: number,
  fit: VideoFitMode = 'contain',
  mirror = true,
): VideoDisplayRect {
  const vw = Math.max(1, videoW);
  const vh = Math.max(1, videoH);
  const cw = Math.max(1, canvasW);
  const ch = Math.max(1, canvasH);
  const scale = fit === 'cover' ? Math.max(cw / vw, ch / vh) : Math.min(cw / vw, ch / vh);
  const renderW = vw * scale;
  const renderH = vh * scale;
  return {
    offsetX: (cw - renderW) * 0.5,
    offsetY: (ch - renderH) * 0.5,
    renderW,
    renderH,
    videoW: vw,
    videoH: vh,
    canvasW: cw,
    canvasH: ch,
    fit,
    mirror,
  };
}

/** Normalized MediaPipe / video coords [0..1] (already mirrored if mirror=true) -> canvas pixel coords. */
export function normToCanvas(p: Pt2, rect: VideoDisplayRect): Pt2 {
  return {
    x: rect.offsetX + p.x * rect.renderW,
    y: rect.offsetY + p.y * rect.renderH,
  };
}

/** Raw unmirrored video/detection buffer normalized coords [0..1] -> canvas pixel coords (applies mirror if enabled). */
export function rawVideoNormToCanvas(p: Pt2, rect: VideoDisplayRect): Pt2 {
  const nx = rect.mirror ? 1 - p.x : p.x;
  return {
    x: rect.offsetX + nx * rect.renderW,
    y: rect.offsetY + p.y * rect.renderH,
  };
}

/** Canvas pixel coords -> normalized mirrored video coords [0..1]. */
export function canvasToNorm(p: Pt2, rect: VideoDisplayRect): Pt2 {
  return {
    x: (p.x - rect.offsetX) / rect.renderW,
    y: (p.y - rect.offsetY) / rect.renderH,
  };
}

/** Raw detection pixel coords (in [0..detW, 0..detH]) -> canvas pixel coords. */
export function detectionPtToCanvas(p: Pt2, detW: number, detH: number, rect: VideoDisplayRect): Pt2 {
  return rawVideoNormToCanvas(
    { x: p.x / Math.max(1, detW), y: p.y / Math.max(1, detH) },
    rect,
  );
}

/** Canvas pixel coords -> raw unmirrored detection pixel coords. */
export function canvasToDetectionPt(p: Pt2, detW: number, detH: number, rect: VideoDisplayRect): Pt2 {
  const n = canvasToNorm(p, rect);
  const rawX = rect.mirror ? 1 - n.x : n.x;
  return { x: rawX * detW, y: n.y * detH };
}

/** Point-in-convex/simple polygon test via ray casting. */
export function pointInPolygon(pt: Pt2, poly: ReadonlyArray<Pt2>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Distance from point p to line segment ab. */
export function distToSegment(p: Pt2, a: Pt2, b: Pt2): { dist: number; t: number; closest: Pt2 } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq)) : 0;
  const closest = { x: a.x + t * dx, y: a.y + t * dy };
  return { dist: Math.hypot(p.x - closest.x, p.y - closest.y), t, closest };
}

export type QuadHitPart =
  | { kind: 'corner'; index: number; dist: number }
  | { kind: 'edge'; index: number; dist: number }
  | { kind: 'center'; dist: number }
  | { kind: 'body' }
  | null;

/** Hit-test corner, edge, center, or interior of a displayed 4-corner quadrilateral. */
export function hitTestQuad(
  pt: Pt2,
  corners: readonly [Pt2, Pt2, Pt2, Pt2],
  cornerRadiusPx = 16,
  edgeRadiusPx = 12,
): QuadHitPart {
  // Priority 1: Corners
  let bestCorner: { index: number; dist: number } | null = null;
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(pt.x - corners[i].x, pt.y - corners[i].y);
    if (d <= cornerRadiusPx && (!bestCorner || d < bestCorner.dist)) {
      bestCorner = { index: i, dist: d };
    }
  }
  if (bestCorner) return { kind: 'corner', ...bestCorner };

  // Priority 2: Center
  const cx = (corners[0].x + corners[1].x + corners[2].x + corners[3].x) * 0.25;
  const cy = (corners[0].y + corners[1].y + corners[2].y + corners[3].y) * 0.25;
  const dc = Math.hypot(pt.x - cx, pt.y - cy);
  if (dc <= cornerRadiusPx) return { kind: 'center', dist: dc };

  // Priority 3: Edges
  let bestEdge: { index: number; dist: number } | null = null;
  for (let i = 0; i < 4; i++) {
    const { dist } = distToSegment(pt, corners[i], corners[(i + 1) % 4]);
    if (dist <= edgeRadiusPx && (!bestEdge || dist < bestEdge.dist)) {
      bestEdge = { index: i, dist };
    }
  }
  if (bestEdge) return { kind: 'edge', ...bestEdge };

  // Priority 4: Body interior
  if (pointInPolygon(pt, corners)) return { kind: 'body' };
  return null;
}
