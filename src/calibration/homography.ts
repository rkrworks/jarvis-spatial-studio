/**
 * Planar 8-DOF homography calibration (Direct Linear Transform with partial-pivoting Gaussian elimination).
 * Maps between normalized/pixel image points on a selected flat surface and real-world planar coordinates
 * when one known dimension (e.g. A4 paper width = 0.21 m) is supplied.
 *
 * Honest monocular limitation: without a known-size reference rectangle, measurements remain explicitly
 * labeled as pixel or estimated ratios — NEVER falsely labeled as centimetres or millimetres.
 */
import type { Pt2 } from '../cameraMode/coordinateMap';

export type MeasurementPrecisionKind = 'pixel' | 'estimated' | 'calibrated' | 'exact_3d';

export interface PlaneCalibration {
  version: 1;
  label: string;
  /** Four ordered CW corners [TL, TR, BR, BL] in normalized mirrored video coords [0..1]. */
  imageCorners: [Pt2, Pt2, Pt2, Pt2];
  /** Known real-world width & height (metres) of the reference rectangle. */
  realWidthM: number;
  realHeightM: number;
  /** Forward 3×3 matrix (row-major): image -> plane metres. */
  H: number[];
  /** Inverse 3×3 matrix (row-major): plane metres -> image. */
  HInv: number[];
  calibratedAt: number;
}

function solveLinear8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (maxAbs < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  return M.map((row) => row[n]);
}

/** Compute 3×3 homography mapping src[0..3] -> dst[0..3]. */
export function computeHomography(
  src: readonly [Pt2, Pt2, Pt2, Pt2],
  dst: readonly [Pt2, Pt2, Pt2, Pt2],
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }
  const h = solveLinear8(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

export function applyHomography(H: readonly number[], p: Pt2): Pt2 {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < 1e-9) return { x: 0, y: 0 };
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

/** Create a versioned plane calibration from a selected 4-corner quad and known real width (metres). */
export function buildPlaneCalibration(
  imageCorners: readonly [Pt2, Pt2, Pt2, Pt2],
  realWidthM: number,
  realHeightM?: number,
  aspect = 16 / 9,
  label = 'Reference Plane',
): PlaneCalibration | null {
  const safeW = Math.max(0.01, realWidthM);
  // Estimate height from image quad aspect ratio if user provided only width
  const imgW =
    (Math.hypot((imageCorners[1].x - imageCorners[0].x) * aspect, imageCorners[1].y - imageCorners[0].y) +
      Math.hypot((imageCorners[2].x - imageCorners[3].x) * aspect, imageCorners[2].y - imageCorners[3].y)) * 0.5;
  const imgH =
    (Math.hypot((imageCorners[3].x - imageCorners[0].x) * aspect, imageCorners[3].y - imageCorners[0].y) +
      Math.hypot((imageCorners[2].x - imageCorners[1].x) * aspect, imageCorners[2].y - imageCorners[1].y)) * 0.5;
  const safeH = realHeightM && realHeightM > 0.01 ? realHeightM : safeW * (imgH / Math.max(1e-4, imgW));

  const worldCorners: [Pt2, Pt2, Pt2, Pt2] = [
    { x: -safeW * 0.5, y: -safeH * 0.5 },
    { x: safeW * 0.5, y: -safeH * 0.5 },
    { x: safeW * 0.5, y: safeH * 0.5 },
    { x: -safeW * 0.5, y: safeH * 0.5 },
  ];

  const H = computeHomography(imageCorners, worldCorners);
  const HInv = computeHomography(worldCorners, imageCorners);
  if (!H || !HInv) return null;

  return {
    version: 1,
    label,
    imageCorners: imageCorners.map((c) => ({ ...c })) as [Pt2, Pt2, Pt2, Pt2],
    realWidthM: safeW,
    realHeightM: safeH,
    H,
    HInv,
    calibratedAt: Date.now(),
  };
}

export interface FormattedCameraMeasurement {
  value: number;
  unitLabel: string;
  precisionKind: MeasurementPrecisionKind;
  text: string;
}

/**
 * Format a camera measurement honestly:
 *  - When plane calibration exists: real metres converted to cm/mm/m labeled `(cal)`.
 *  - Without plane calibration: pixel distance labeled `px (uncalibrated)`.
 */
export function formatCameraDistance(
  p1Norm: Pt2,
  p2Norm: Pt2,
  videoW: number,
  videoH: number,
  calibration: PlaneCalibration | null,
): FormattedCameraMeasurement {
  if (calibration) {
    const w1 = applyHomography(calibration.H, p1Norm);
    const w2 = applyHomography(calibration.H, p2Norm);
    const meters = Math.hypot(w2.x - w1.x, w2.y - w1.y);
    const cm = meters * 100;
    return {
      value: meters,
      unitLabel: 'cm (cal)',
      precisionKind: 'calibrated',
      text: `${cm.toFixed(1)} cm (cal)`,
    };
  }
  const px = Math.hypot((p2Norm.x - p1Norm.x) * videoW, (p2Norm.y - p1Norm.y) * videoH);
  return {
    value: px,
    unitLabel: 'px',
    precisionKind: 'pixel',
    text: `${Math.round(px)} px`,
  };
}
