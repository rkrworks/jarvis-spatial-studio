/**
 * Metric synthetic hand & recorded-clip benchmark generator.
 * Produces 21-point hands in true metres (`worldLandmarks`) + aspect-corrected screen
 * coordinates (`landmarks`) at arbitrary camera yaw/pitch angles, both Left/Right hands,
 * including pinch gaps oriented straight toward the camera (Z-axis!).
 *
 * Clearly labeled as synthetic benchmark clips until real webcam clips are recorded in Gesture Lab.
 */
import type { GestureName, Handedness, Landmark3D, TrackedHand } from '../types/spatial';
import { L } from './poseFeatures';
import { PinchDetector, type PinchThresholds } from '../tracking/pinchDetector';
import { deriveTrackedHand } from '../tracking/handTracker';
import { DEFAULT_CALIBRATION, GestureEngine } from './gestureEngine';

export interface SyntheticPoseSpec {
  /** Curl 0..1 for [thumb, index, middle, ring, pinky]. */
  curl: [number, number, number, number, number];
  /** Target 3D fingertip centre gap in metres for thumb-to-index (undefined = natural). */
  pinchGapM?: number;
  /** Which finger thumb touches/approaches when pinchGapM is defined. */
  pinchFinger?: 'index' | 'middle' | 'ring' | 'little';
  /** In-plane roll in radians. */
  roll?: number;
  /** Out-of-plane yaw around Y axis in radians (positive turns thumb toward camera). */
  yaw?: number;
  /** Out-of-plane pitch around X axis in radians. */
  pitch?: number;
  /** Force thumb-index gap straight toward the camera Z axis! */
  zAxisGap?: boolean;
  /** Palm scale factor (metres for wrist→middle MCP, typical adult ~0.085 m). */
  palmLengthM?: number;
}

export const SYNTHETIC_POSE_SPECS: Partial<Record<GestureName, SyntheticPoseSpec>> = {
  open_palm: { curl: [0, 0, 0, 0, 0] },
  fist: { curl: [1, 1, 1, 1, 1] },
  point: { curl: [0.95, 0, 1, 1, 1] },
  two_finger: { curl: [0.95, 0, 0, 1, 1] },
  three_finger: { curl: [0.95, 0, 0, 0, 1] },
  four_finger: { curl: [1, 0, 0, 0, 0] },
  thumbs_up: { curl: [0, 1, 1, 1, 1], roll: -Math.PI / 2 },
  thumbs_down: { curl: [0, 1, 1, 1, 1], roll: Math.PI / 2 },
  l_shape: { curl: [0, 0, 1, 1, 1] },
  pinky_up: { curl: [0.95, 1, 1, 1, 0] },
  rock_sign: { curl: [0.95, 0, 1, 1, 0] },
  call_sign: { curl: [0, 1, 1, 1, 0] },
  pinch: { curl: [0.25, 0.45, 0.8, 0.85, 0.9], pinchGapM: 0.011, pinchFinger: 'index' },
  ok_sign: { curl: [0.25, 0.45, 0, 0, 0], pinchGapM: 0.011, pinchFinger: 'index' },
  pinch_middle: { curl: [0.25, 0.15, 0.48, 0.85, 0.9], pinchGapM: 0.011, pinchFinger: 'middle' },
  pinch_ring: { curl: [0.25, 0.15, 0.15, 0.5, 0.85], pinchGapM: 0.011, pinchFinger: 'ring' },
  pinch_little: { curl: [0.25, 0.15, 0.15, 0.2, 0.52], pinchGapM: 0.011, pinchFinger: 'little' },
};

const FINGERS = [
  { mcp: [-0.24, 0.96, 0] as const, dirDeg: 97, seg: [0.48, 0.28, 0.22] as const },
  { mcp: [0, 1, 0] as const, dirDeg: 90, seg: [0.52, 0.32, 0.24] as const },
  { mcp: [0.19, 0.95, 0] as const, dirDeg: 84, seg: [0.48, 0.30, 0.22] as const },
  { mcp: [0.36, 0.84, 0] as const, dirDeg: 76, seg: [0.38, 0.22, 0.20] as const },
];
const FLEX_DEG = [75, 100, 70];
const THUMB_OPEN: Array<[number, number, number]> = [
  [-0.22, 0.18, 0],
  [-0.48, 0.36, -0.02],
  [-0.71, 0.52, -0.03],
  [-0.91, 0.66, -0.04],
];
const THUMB_TUCK: Array<[number, number, number]> = [
  [-0.20, 0.18, -0.02],
  [-0.38, 0.45, -0.12],
  [-0.30, 0.72, -0.30],
  [-0.08, 0.86, -0.42],
];

const TIP_FOR_FINGER = { index: L.INDEX_TIP, middle: L.MIDDLE_TIP, ring: L.RING_TIP, little: L.PINKY_TIP } as const;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Deterministic pseudo-random generator for reproducible benchmark numbers. */
function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Generate paired metric `worldLandmarks` (metres) and projected normalized `landmarks` [0..1].
 */
export function buildMetricHand(
  spec: SyntheticPoseSpec,
  handedness: Handedness,
  opts: {
    cx?: number;
    cy?: number;
    aspect?: number;
    palmScreenLen?: number;
    jitterM?: number;
    seed?: number;
  } = {},
): { landmarks: Landmark3D[]; worldLandmarks: Landmark3D[] } {
  const palmM = spec.palmLengthM ?? 0.085;
  const cx = opts.cx ?? 0.5;
  const cy = opts.cy ?? 0.55;
  const aspect = opts.aspect ?? 16 / 9;
  const palmScreenLen = opts.palmScreenLen ?? 0.22;
  const jitterM = opts.jitterM ?? 0;
  const rng = opts.seed !== undefined ? mulberry32(opts.seed) : () => 0.5;
  const sx = handedness === 'Left' ? -1 : 1;

  const local: Array<[number, number, number]> = new Array(21);
  local[L.WRIST] = [0, 0, 0];

  for (let f = 0; f < 4; f++) {
    const { mcp, dirDeg, seg } = FINGERS[f];
    const c = spec.curl[f + 1];
    const base = L.INDEX_MCP + f * 4;
    local[base] = [mcp[0], mcp[1], mcp[2]];
    const rad = (dirDeg * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    let p: [number, number, number] = [mcp[0], mcp[1], mcp[2]];
    let phi = 0;
    for (let s = 0; s < 3; s++) {
      phi += (FLEX_DEG[s] * c * Math.PI) / 180;
      p = [p[0] + seg[s] * dx * Math.cos(phi), p[1] + seg[s] * dy * Math.cos(phi), p[2] - seg[s] * Math.sin(phi)];
      local[base + 1 + s] = p;
    }
  }

  for (let i = 0; i < 4; i++) {
    local[L.THUMB_CMC + i] = [
      lerp(THUMB_OPEN[i][0], THUMB_TUCK[i][0], spec.curl[0]),
      lerp(THUMB_OPEN[i][1], THUMB_TUCK[i][1], spec.curl[0]),
      lerp(THUMB_OPEN[i][2], THUMB_TUCK[i][2], spec.curl[0]),
    ];
  }

  // Convert local normalized palm units to real metres BEFORE positioning exact metric pinch gap
  const worldRaw: Array<[number, number, number]> = local.map(([x, y, z]) => [x * sx * palmM, y * palmM, z * palmM]);

  if (spec.pinchGapM !== undefined) {
    const tipIdx = TIP_FOR_FINGER[spec.pinchFinger ?? 'index'];
    const target = worldRaw[tipIdx];
    const gap = spec.pinchGapM;
    const dest: [number, number, number] = spec.zAxisGap
      ? [target[0], target[1], target[2] - gap]
      : [target[0] - sx * gap * 0.78, target[1] - gap * 0.62, target[2]];
    const cur = worldRaw[L.THUMB_TIP];
    const d: [number, number, number] = [dest[0] - cur[0], dest[1] - cur[1], dest[2] - cur[2]];
    const w = [0.15, 0.4, 0.72, 1.0];
    for (let i = 0; i < 4; i++) {
      const q = worldRaw[L.THUMB_CMC + i];
      worldRaw[L.THUMB_CMC + i] = [q[0] + d[0] * w[i], q[1] + d[1] * w[i], q[2] + d[2] * w[i]];
    }
  }

  // Apply 3D rotations (mirror-aware roll so thumbs_up always points UP for both Left and Right hands)
  const rollRad = (spec.roll ?? 0) * sx;
  const cr = Math.cos(rollRad), sr = Math.sin(rollRad);
  const cyaw = Math.cos(spec.yaw ?? 0), syaw = Math.sin(spec.yaw ?? 0);
  const cp = Math.cos(spec.pitch ?? 0), sp = Math.sin(spec.pitch ?? 0);

  const worldLandmarks: Landmark3D[] = worldRaw.map(([x0, y0, z0]) => {
    // Roll (Z)
    const x1 = x0 * cr - y0 * sr;
    const y1 = x0 * sr + y0 * cr;
    const z1 = z0;
    // Yaw (Y)
    const x2 = x1 * cyaw + z1 * syaw;
    const y2 = y1;
    const z2 = -x1 * syaw + z1 * cyaw;
    // Pitch (X)
    const x3 = x2;
    const y3 = y2 * cp - z2 * sp;
    const z3 = y2 * sp + z2 * cp;

    const jx = jitterM > 0 ? gauss(rng) * jitterM : 0;
    const jy = jitterM > 0 ? gauss(rng) * jitterM : 0;
    const jz = jitterM > 0 ? gauss(rng) * jitterM : 0;
    return { x: x3 + jx, y: y3 + jy, z: z3 + jz };
  });

  // Project metric worldLandmarks to isotropic aspect-corrected [0..1] screen coords
  const pxScale = palmScreenLen / palmM;
  const landmarks: Landmark3D[] = worldLandmarks.map((p) => ({
    x: cx + (p.x * pxScale) / aspect,
    y: cy - p.y * pxScale,
    z: (p.z * pxScale) / aspect,
  }));

  return { landmarks, worldLandmarks };
}

export interface PinchBenchmarkReport {
  source: 'synthetic_metric_clips';
  clipCount: number;
  trialsPerCondition: number;
  gap6cmPinches: number;
  gap6cmFrames: number;
  gap3cmPinches: number;
  gap3cmFrames: number;
  touchingTrials: number;
  touchingDetectedWithin200ms: number;
  touchingDetectionRatePct: number;
  touchingMedianLatencyMs: number;
  touchingP95LatencyMs: number;
  guardRejectedOccluded: boolean;
  guardRejectedLowConf: boolean;
  guardRejectedOutOfFrame: boolean;
  guardRejectedFist: boolean;
  passAll: boolean;
}

/**
 * Acceptance suite across both hands, multiple yaw/pitch angles, straight-toward-camera Z gaps,
 * realistic 30 fps frame cadence (33.3 ms), and landmark jitter (~1.2 mm sigma).
 */
export function runPinchAcceptanceSuite(thresholds?: Partial<PinchThresholds>): PinchBenchmarkReport {
  const angles: Array<{ yaw: number; pitch: number; zAxisGap?: boolean }> = [
    { yaw: 0, pitch: 0 },
    { yaw: 0.45, pitch: 0.1 },
    { yaw: -0.45, pitch: -0.1 },
    { yaw: 0.85, pitch: 0.2 },
    { yaw: 0, pitch: 0, zAxisGap: true }, // straight toward camera!
    { yaw: 0.25, pitch: 0.25, zAxisGap: true },
  ];
  const hands: Handedness[] = ['Left', 'Right'];
  const dtMs = 1000 / 30;
  let seed = 42;

  const evalGap = (gapM: number) => {
    let pinches = 0;
    let frames = 0;
    for (const hand of hands) {
      for (const ang of angles) {
        const det = new PinchDetector(thresholds);
        for (let f = 0; f < 18; f++) {
          frames++;
          const { landmarks, worldLandmarks } = buildMetricHand(
            {
              curl: [0.25, 0.4, 0.8, 0.8, 0.85],
              pinchGapM: gapM,
              yaw: ang.yaw,
              pitch: ang.pitch,
              zAxisGap: ang.zAxisGap,
            },
            hand,
            { jitterM: 0.0012, seed: seed++ },
          );
          const out = det.update({
            handedness: hand,
            score: 0.96,
            landmarks,
            worldLandmarks,
            aspect: 16 / 9,
            occluded: false,
            isFist: false,
            timestampMs: f * dtMs,
          });
          if (out.index.pinching) pinches++;
        }
      }
    }
    return { pinches, frames };
  };

  const g6 = evalGap(0.060);
  const g3 = evalGap(0.030);

  // Touching trials: fingertip landmark centers sit ~0.9–1.35 cm apart when skin touches
  const latencies: number[] = [];
  let touchingTrials = 0;
  let detectedWithin200 = 0;

  for (const hand of hands) {
    for (const ang of angles) {
      for (const gapM of [0.009, 0.011, 0.013]) {
        touchingTrials++;
        const det = new PinchDetector(thresholds);
        let hitAtMs: number | null = null;
        for (let f = 0; f < 10; f++) {
          const { landmarks, worldLandmarks } = buildMetricHand(
            {
              curl: [0.25, 0.45, 0.75, 0.8, 0.85],
              pinchGapM: gapM,
              yaw: ang.yaw,
              pitch: ang.pitch,
              zAxisGap: ang.zAxisGap,
            },
            hand,
            { jitterM: 0.0012, seed: seed++ },
          );
          const out = det.update({
            handedness: hand,
            score: 0.96,
            landmarks,
            worldLandmarks,
            aspect: 16 / 9,
            occluded: false,
            isFist: false,
            timestampMs: f * dtMs,
          });
          if (out.index.pinching && hitAtMs === null) {
            hitAtMs = f * dtMs;
            break;
          }
        }
        if (hitAtMs !== null && hitAtMs <= 200) {
          detectedWithin200++;
          latencies.push(hitAtMs);
        }
      }
    }
  }

  latencies.sort((a, b) => a - b);
  const med = latencies.length ? latencies[Math.floor(latencies.length / 2)] : 999;
  const p95 = latencies.length ? latencies[Math.floor((latencies.length - 1) * 0.95)] : 999;
  const rate = touchingTrials ? (detectedWithin200 / touchingTrials) * 100 : 0;

  // Guard checks
  const testGuard = (opts: { occluded?: boolean; score?: number; cx?: number; fist?: boolean }) => {
    const det = new PinchDetector(thresholds);
    let any = false;
    for (let f = 0; f < 6; f++) {
      const { landmarks, worldLandmarks } = buildMetricHand(
        {
          curl: opts.fist ? [0.95, 0.95, 0.95, 0.95, 0.95] : [0.25, 0.45, 0.75, 0.8, 0.85],
          pinchGapM: 0.010,
        },
        'Right',
        { cx: opts.cx ?? 0.5 },
      );
      const res = det.update({
        handedness: 'Right',
        score: opts.score ?? 0.96,
        landmarks,
        worldLandmarks,
        aspect: 16 / 9,
        occluded: Boolean(opts.occluded),
        isFist: Boolean(opts.fist),
        timestampMs: f * dtMs,
      });
      if (res.index.pinching) any = true;
    }
    return !any;
  };

  const guardRejectedOccluded = testGuard({ occluded: true });
  const guardRejectedLowConf = testGuard({ score: 0.35 });
  const guardRejectedOutOfFrame = testGuard({ cx: 0.02 });
  const guardRejectedFist = testGuard({ fist: true });

  return {
    source: 'synthetic_metric_clips',
    clipCount: hands.length * angles.length,
    trialsPerCondition: hands.length * angles.length,
    gap6cmPinches: g6.pinches,
    gap6cmFrames: g6.frames,
    gap3cmPinches: g3.pinches,
    gap3cmFrames: g3.frames,
    touchingTrials,
    touchingDetectedWithin200ms: detectedWithin200,
    touchingDetectionRatePct: Number(rate.toFixed(1)),
    touchingMedianLatencyMs: Number(med.toFixed(1)),
    touchingP95LatencyMs: Number(p95.toFixed(1)),
    guardRejectedOccluded,
    guardRejectedLowConf,
    guardRejectedOutOfFrame,
    guardRejectedFist,
    passAll:
      g6.pinches === 0 &&
      g3.pinches === 0 &&
      rate >= 95 &&
      guardRejectedOccluded &&
      guardRejectedLowConf &&
      guardRejectedOutOfFrame &&
      guardRejectedFist,
  };
}

export interface ConfusionSummary {
  poses: GestureName[];
  matrix: Record<string, Record<string, number>>;
  accuracyPct: number;
  confusedPairs: Array<{ expected: GestureName; predicted: GestureName; count: number }>;
}

/** Run pose confusion matrix over all single-hand static poses across angles & both hands. */
export function runGestureConfusionMatrix(): ConfusionSummary {
  const poses = Object.keys(SYNTHETIC_POSE_SPECS) as GestureName[];
  const matrix: Record<string, Record<string, number>> = {};
  let total = 0;
  let correct = 0;
  const confused: Record<string, number> = {};

  for (const expected of poses) {
    matrix[expected] = {};
    const spec = SYNTHETIC_POSE_SPECS[expected]!;
    for (const hand of ['Left', 'Right'] as const) {
      for (const yaw of [-0.25, 0, 0.25]) {
        const engine = new GestureEngine(DEFAULT_CALIBRATION);
        let predicted: GestureName = 'none';
        for (let f = 0; f < 16; f++) {
          const { landmarks, worldLandmarks } = buildMetricHand(
            { ...spec, yaw },
            hand,
            { jitterM: 0.0008, seed: 1000 + f * 7 + expected.length },
          );
          const th: TrackedHand = deriveTrackedHand(hand, 0.96, landmarks, worldLandmarks, f * 33.3, false, 16 / 9);
          const snap = engine.update([th], f * 33.3, 'idle');
          const act = snap.handStates[hand]?.activeGesture ?? 'none';
          if (act !== 'none') predicted = act;
        }
        matrix[expected][predicted] = (matrix[expected][predicted] ?? 0) + 1;
        total++;
        if (predicted === expected) correct++;
        else {
          const key = `${expected}|${predicted}`;
          confused[key] = (confused[key] ?? 0) + 1;
        }
      }
    }
  }

  const confusedPairs = Object.entries(confused)
    .map(([k, count]) => {
      const [expected, predicted] = k.split('|') as [GestureName, GestureName];
      return { expected, predicted, count };
    })
    .sort((a, b) => b.count - a.count);

  return {
    poses,
    matrix,
    accuracyPct: total ? Number(((correct / total) * 100).toFixed(1)) : 0,
    confusedPairs,
  };
}
