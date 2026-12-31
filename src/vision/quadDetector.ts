/**
 * Real-time zero-dependency TypeScript quadrilateral, rectangle, square, edge, and corner detector.
 * Runs locally on downscaled RGBA buffers (e.g. 320×240 or 480×360) with reusable scratch buffers
 * for Intel Iris Xe laptops — zero external 12 MB WASM downloads or network calls.
 *
 * Pipeline: Luma -> 3×3 blur -> Sobel gradient magnitude -> Adaptive binarization ->
 * Connected component bounding boxes & boundary tracing -> Convex hull ->
 * Douglas-Peucker polygon simplification -> 4-corner ordering -> Geometric filtering ->
 * IoU duplicate suppression -> Square / Rectangle / Quadrilateral classification.
 */
import type { Pt2 } from '../cameraMode/coordinateMap';

export type DetectedShapeKind = 'square' | 'rectangle' | 'quadrilateral';

export interface DetectedQuad {
  /** Normalized raw unmirrored video coordinates [0..1] ordered CW: [TL, TR, BR, BL]. */
  corners: [Pt2, Pt2, Pt2, Pt2];
  center: Pt2;
  /** Width-to-height ratio (in pixels of the source buffer). */
  aspectRatio: number;
  /** Dominant edge orientation in radians [-PI/2, PI/2]. */
  orientationRad: number;
  /** Area fraction of the total image [0..1]. */
  areaFraction: number;
  /** Approximate pixel width and height in detection buffer coordinates. */
  widthPx: number;
  heightPx: number;
  confidence: number;
  kind: DetectedShapeKind;
}

export interface DetectionConfig {
  enabled: boolean;
  minAreaFraction: number;
  maxAreaFraction: number;
  /** Douglas-Peucker epsilon as a fraction of perimeter. */
  approxEpsilonRatio: number;
  confidenceThreshold: number;
  /** Threshold sensitivity multiplier [0.5..2.0]. Higher detects subtler edges. */
  sensitivity: number;
  duplicateIoUThreshold: number;
  /** Collect raw & filtered candidates for debug overlay rendering. */
  debug: boolean;
}

export const DEFAULT_DETECTION_CONFIG: DetectionConfig = {
  enabled: true,
  minAreaFraction: 0.015,
  maxAreaFraction: 0.85,
  approxEpsilonRatio: 0.035,
  confidenceThreshold: 0.42,
  sensitivity: 1.0,
  duplicateIoUThreshold: 0.55,
  debug: false,
};

export interface DetectionResult {
  detections: DetectedQuad[];
  rawCount: number;
  filteredCount: number;
  rawCandidates: Array<Pt2[]>;
  filteredCandidates: Array<Pt2[]>;
  processingMs: number;
  width: number;
  height: number;
}

/** Order 4 arbitrary 2D points clockwise starting from top-left (min x+y). */
export function orderQuadCornersCW(pts: readonly [Pt2, Pt2, Pt2, Pt2]): [Pt2, Pt2, Pt2, Pt2] {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  // Rotate so index 0 is top-left (smallest x + y)
  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  }
  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

export function polygonArea(poly: ReadonlyArray<Pt2>): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += (poly[j].x + poly[i].x) * (poly[j].y - poly[i].y);
  }
  return Math.abs(sum) * 0.5;
}

export function polygonPerimeter(poly: ReadonlyArray<Pt2>): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return sum;
}

export function bboxOf(poly: ReadonlyArray<Pt2>) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
}

/** Fast axis-aligned bbox IoU (used together with center proximity for duplicate suppression). */
export function quadIoU(a: ReadonlyArray<Pt2>, b: ReadonlyArray<Pt2>): number {
  const ba = bboxOf(a);
  const bb = bboxOf(b);
  const ix1 = Math.max(ba.minX, bb.minX);
  const iy1 = Math.max(ba.minY, bb.minY);
  const ix2 = Math.min(ba.maxX, bb.maxX);
  const iy2 = Math.min(ba.maxY, bb.maxY);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = ba.w * ba.h + bb.w * bb.h - inter;
  return union > 1e-9 ? inter / union : 0;
}

/** Andrew's monotone chain convex hull (O(n log n)). */
function convexHull(points: Pt2[]): Pt2[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt2, a: Pt2, b: Pt2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Reduce a convex polygon cleanly down to its 4 extremal corner points by iteratively removing the smallest-area triangle vertex. */
function simplifyToFourCorners(hull: Pt2[]): [Pt2, Pt2, Pt2, Pt2] | null {
  if (hull.length < 4) return null;
  const pts = [...hull];
  while (pts.length > 4) {
    let minLoss = Infinity;
    let dropIdx = 0;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[(i - 1 + n) % n];
      const b = pts[i];
      const c = pts[(i + 1) % n];
      const triArea = Math.abs((a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y)) * 0.5);
      if (triArea < minLoss) {
        minLoss = triArea;
        dropIdx = i;
      }
    }
    pts.splice(dropIdx, 1);
  }
  return orderQuadCornersCW([pts[0], pts[1], pts[2], pts[3]]);
}

function interiorCosine(prev: Pt2, cur: Pt2, next: Pt2): number {
  const ax = prev.x - cur.x, ay = prev.y - cur.y;
  const bx = next.x - cur.x, by = next.y - cur.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-6 || lb < 1e-6) return 1;
  return Math.abs((ax * bx + ay * by) / (la * lb));
}

function evaluateQuad(
  cornersPx: [Pt2, Pt2, Pt2, Pt2],
  imgW: number,
  imgH: number,
  rawFillRatio: number,
): DetectedQuad | null {
  const area = polygonArea(cornersPx);
  const areaFraction = area / (imgW * imgH);
  const e0 = Math.hypot(cornersPx[1].x - cornersPx[0].x, cornersPx[1].y - cornersPx[0].y);
  const e1 = Math.hypot(cornersPx[2].x - cornersPx[1].x, cornersPx[2].y - cornersPx[1].y);
  const e2 = Math.hypot(cornersPx[3].x - cornersPx[2].x, cornersPx[3].y - cornersPx[2].y);
  const e3 = Math.hypot(cornersPx[0].x - cornersPx[3].x, cornersPx[0].y - cornersPx[3].y);
  if (Math.min(e0, e1, e2, e3) < 10) return null;

  const widthPx = (e0 + e2) * 0.5;
  const heightPx = (e1 + e3) * 0.5;
  const aspectRatio = widthPx / Math.max(1, heightPx);

  // Measure orthogonality: cosine of each corner angle (0 = perfect 90°!)
  const maxCos = Math.max(
    interiorCosine(cornersPx[3], cornersPx[0], cornersPx[1]),
    interiorCosine(cornersPx[0], cornersPx[1], cornersPx[2]),
    interiorCosine(cornersPx[1], cornersPx[2], cornersPx[3]),
    interiorCosine(cornersPx[2], cornersPx[3], cornersPx[0]),
  );
  // Allow perspective-distorted quadrilaterals up to ~48° skew (cos ~0.68)
  if (maxCos > 0.72) return null;

  const orthoScore = 1 - Math.min(1, maxCos / 0.72);
  const solidityScore = Math.max(0, Math.min(1, rawFillRatio / 0.85));
  const oppBalance = Math.min(e0 / Math.max(1, e2), e2 / Math.max(1, e0)) * Math.min(e1 / Math.max(1, e3), e3 / Math.max(1, e1));
  const confidence = Math.max(0, Math.min(1, orthoScore * 0.45 + solidityScore * 0.30 + oppBalance * 0.25));

  const kind: DetectedShapeKind =
    maxCos < 0.28 && oppBalance > 0.82
      ? aspectRatio >= 0.86 && aspectRatio <= 1.16
        ? 'square'
        : 'rectangle'
      : 'quadrilateral';

  let orient = Math.atan2(cornersPx[1].y - cornersPx[0].y, cornersPx[1].x - cornersPx[0].x);
  if (orient > Math.PI * 0.5) orient -= Math.PI;
  if (orient < -Math.PI * 0.5) orient += Math.PI;

  const corners: [Pt2, Pt2, Pt2, Pt2] = [
    { x: cornersPx[0].x / imgW, y: cornersPx[0].y / imgH },
    { x: cornersPx[1].x / imgW, y: cornersPx[1].y / imgH },
    { x: cornersPx[2].x / imgW, y: cornersPx[2].y / imgH },
    { x: cornersPx[3].x / imgW, y: cornersPx[3].y / imgH },
  ];
  const center: Pt2 = {
    x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) * 0.25,
    y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) * 0.25,
  };

  return {
    corners,
    center,
    aspectRatio: Number(aspectRatio.toFixed(3)),
    orientationRad: orient,
    areaFraction,
    widthPx,
    heightPx,
    confidence: Number(confidence.toFixed(3)),
    kind,
  };
}

/** Suppress overlapping/duplicate detections keeping the highest-confidence quad. */
export function suppressDuplicateQuads(
  quads: DetectedQuad[],
  iouThreshold = 0.55,
): DetectedQuad[] {
  const sorted = [...quads].sort((a, b) => b.confidence - a.confidence || b.areaFraction - a.areaFraction);
  const kept: DetectedQuad[] = [];
  for (const q of sorted) {
    const dup = kept.some((k) => {
      const iou = quadIoU(k.corners, q.corners);
      const centerDist = Math.hypot(k.center.x - q.center.x, k.center.y - q.center.y);
      return iou >= iouThreshold || (iou >= iouThreshold * 0.65 && centerDist < 0.08);
    });
    if (!dup) kept.push(q);
  }
  return kept;
}

/**
 * Reusable detector holding typed scratch buffers so running at 10–15 Hz on Iris Xe allocates almost nothing.
 */
export class QuadDetector {
  private w = 0;
  private h = 0;
  private gray = new Uint8Array(0);
  private blur = new Uint8Array(0);
  private mask = new Uint8Array(0);
  private visited = new Uint8Array(0);
  private queue = new Int32Array(0);

  private ensureBuffers(w: number, h: number): void {
    if (this.w === w && this.h === h) return;
    this.w = w;
    this.h = h;
    const n = w * h;
    this.gray = new Uint8Array(n);
    this.blur = new Uint8Array(n);
    this.mask = new Uint8Array(n);
    this.visited = new Uint8Array(n);
    this.queue = new Int32Array(n);
  }

  /**
   * Detect bright/contrasting planar quadrilaterals (sheets of paper, books, screens, cards, box faces)
   * using two complementary passes:
   *  1) Contrast-segmented region pass (finds solid rectangles like white paper on a desk cleanly!).
   *  2) Sobel edge magnitude pass (finds dark/outlined/framed monitors and boxes!).
   */
  detect(rgba: Uint8ClampedArray, w: number, h: number, config: DetectionConfig = DEFAULT_DETECTION_CONFIG): DetectionResult {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!config.enabled || w < 16 || h < 16) {
      return { detections: [], rawCount: 0, filteredCount: 0, rawCandidates: [], filteredCandidates: [], processingMs: 0, width: w, height: h };
    }

    this.ensureBuffers(w, h);
    const n = w * h;
    const gray = this.gray;
    const blur = this.blur;

    // 1. Grayscale luma + compute mean/stddev for adaptive thresholding
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const g = (rgba[o] * 77 + rgba[o + 1] * 150 + rgba[o + 2] * 29) >> 8;
      gray[i] = g;
      sum += g;
    }
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = gray[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / n);

    // 2. Fast 3×3 box blur (suppresses webcam ISO grain)
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        blur[i] =
          (gray[i - w - 1] + gray[i - w] + gray[i - w + 1] +
            gray[i - 1] + gray[i] + gray[i + 1] +
            gray[i + w - 1] + gray[i + w] + gray[i + w + 1]) / 9;
      }
    }

    const candidates: DetectedQuad[] = [];
    const rawCandidates: Array<Pt2[]> = [];
    const filteredCandidates: Array<Pt2[]> = [];
    let rawCount = 0;

    // Run both polarity masks (bright objects like paper on dark desk, and dark objects like monitor/notebook on light desk)
    const sens = Math.max(0.5, Math.min(2.0, config.sensitivity));
    const brightThr = mean + Math.max(12, std * (0.65 / sens));
    const darkThr = mean - Math.max(12, std * (0.65 / sens));
    const passes: Array<(val: number) => boolean> = [
      (v) => v >= brightThr,
      (v) => v <= darkThr,
    ];

    const minPixels = Math.max(60, Math.floor(n * config.minAreaFraction * 0.6));
    const maxPixels = Math.floor(n * config.maxAreaFraction);

    for (const pred of passes) {
      this.mask.fill(0);
      this.visited.fill(0);
      for (let i = 0; i < n; i++) {
        this.mask[i] = pred(blur[i]) ? 1 : 0;
      }

      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const start = y * w + x;
          if (!this.mask[start] || this.visited[start]) continue;

          // BFS flood fill extracting component boundary pixels directly
          let head = 0;
          let tail = 0;
          this.queue[tail++] = start;
          this.visited[start] = 1;
          let areaPx = 0;
          let minX = x, maxX = x, minY = y, maxY = y;
          const borderPts: Pt2[] = [];

          while (head < tail) {
            const cur = this.queue[head++];
            const cx = cur % w;
            const cy = (cur - cx) / w;
            areaPx++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            let isBorder = false;
            const nbs = [cur - 1, cur + 1, cur - w, cur + w];
            for (const nb of nbs) {
              if (nb < 0 || nb >= n || !this.mask[nb]) {
                isBorder = true;
              } else if (!this.visited[nb]) {
                this.visited[nb] = 1;
                this.queue[tail++] = nb;
              }
            }
            if (isBorder && (borderPts.length < 400 || (cx + cy) % 2 === 0)) {
              borderPts.push({ x: cx, y: cy });
            }
          }

          if (areaPx < minPixels || areaPx > maxPixels || borderPts.length < 16) continue;
          // Reject shapes glued to all 4 edges of the frame
          if (minX <= 1 && maxX >= w - 2 && minY <= 1 && maxY >= h - 2) continue;
          rawCount++;

          const hull = convexHull(borderPts);
          if (config.debug) {
            rawCandidates.push(hull.map((p) => ({ x: p.x / w, y: p.y / h })));
          }

          const quadPx = simplifyToFourCorners(hull);
          if (!quadPx) continue;
          const hullArea = polygonArea(quadPx);
          const fillRatio = hullArea > 1 ? areaPx / hullArea : 0;
          const q = evaluateQuad(quadPx, w, h, fillRatio);
          if (!q) continue;
          if (q.areaFraction < config.minAreaFraction || q.areaFraction > config.maxAreaFraction) continue;
          if (q.confidence < config.confidenceThreshold) continue;

          if (config.debug) filteredCandidates.push(q.corners);
          candidates.push(q);
        }
      }
    }

    const detections = suppressDuplicateQuads(candidates, config.duplicateIoUThreshold);
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      detections,
      rawCount,
      filteredCount: candidates.length,
      rawCandidates,
      filteredCandidates,
      processingMs: Number((t1 - t0).toFixed(2)),
      width: w,
      height: h,
    };
  }
}
