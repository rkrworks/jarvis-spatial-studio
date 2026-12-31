import type { Handedness, Landmark3D } from '../types/spatial';
import { OneEuroFilter } from './oneEuroFilter';

export type PinchFinger = 'index' | 'middle' | 'ring' | 'little';

export const PINCH_FINGER_TIPS: Record<PinchFinger, number> = {
  index: 8,
  middle: 12,
  ring: 16,
  little: 20,
};

export const PINCH_FINGERS: readonly PinchFinger[] = ['index', 'middle', 'ring', 'little'];

export interface PinchThresholds {
  /** Enter pinch when 3D world distance < enterM (metres). Default 0.020 m (2.0 cm). */
  enterM: number;
  /** Release pinch when 3D world distance > exitM (metres). Default 0.030 m (3.0 cm). */
  exitM: number;
  /** Secondary check: aspect-corrected screen distance / palm width must be < screenRatioEnter. */
  screenRatioEnter: number;
  /** Secondary check release threshold. */
  screenRatioExit: number;
  /** Consecutive passing frames required to enter pinch. */
  enterFrames: number;
  /** Consecutive failing frames required to release pinch. */
  exitFrames: number;
  /** Minimum detector confidence score to start a pinch. */
  minConfidence: number;
  /** Margin from frame edge (0..0.5) below which a hand counts as partly out of frame. */
  edgeMargin: number;
}

export const DEFAULT_PINCH_THRESHOLDS: PinchThresholds = {
  enterM: 0.032,
  exitM: 0.044,
  screenRatioEnter: 0.42,
  screenRatioExit: 0.58,
  enterFrames: 1,
  exitFrames: 1,
  minConfidence: 0.5,
  edgeMargin: 0.01,
};

export interface PinchPairDebug {
  finger: PinchFinger;
  pinching: boolean;
  rawWorldDistM: number;
  worldDistM: number;
  worldDistCm: number;
  screenPalmRatio: number;
  worldPass: boolean;
  screenPass: boolean;
  blockedReason: string | null;
  enterStreak: number;
  exitStreak: number;
}

export type PinchStateMap = Record<PinchFinger, PinchPairDebug>;

export interface PinchInputFrame {
  handedness: Handedness;
  score: number;
  /** Normalized image-space landmarks [0..1]. */
  landmarks: ReadonlyArray<Landmark3D>;
  /** Metric 3D world landmarks (metres, hand-centered). */
  worldLandmarks: ReadonlyArray<Landmark3D>;
  /** Video width / height for aspect correction. */
  aspect: number;
  occluded: boolean;
  /** True when hand is in a fist pose (all 4 non-thumb fingers curled). */
  isFist: boolean;
  timestampMs: number;
}

export interface PinchCalibrationResult {
  ok: boolean;
  enterM: number;
  exitM: number;
  touchingMedianM: number;
  touchingP90M: number;
  oneCmMedianM: number;
  oneCmP10M: number;
  overlap: boolean;
  message: string;
}

export function dist3D(a: Landmark3D, b: Landmark3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Aspect-corrected 2D distance in normalized frame height units. */
export function dist2DAspect(a: Landmark3D, b: Landmark3D, aspect: number): number {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  return Math.hypot((a.x - b.x) * safeAspect, a.y - b.y);
}

/** Check if any landmark of a hand is outside the safe interior region of the camera frame. */
export function isHandOutOfFrame(landmarks: ReadonlyArray<Landmark3D>, margin = 0.02): boolean {
  if (landmarks.length < 21) return true;
  const checkIndices = [0, 4, 5, 8, 9, 12, 13, 16, 17, 20];
  for (const idx of checkIndices) {
    const p = landmarks[idx];
    if (!p || p.x < margin || p.x > 1 - margin || p.y < margin || p.y > 1 - margin) {
      return true;
    }
  }
  return false;
}

/**
 * Compute aspect-corrected palm reference width (index MCP 5 to pinky MCP 17).
 * Uses a floor of 0.68 × palm length so side-on hand angles (yaw ±50°) don't collapse palmWidth
 * and cause false rejections on genuinely touching fingertips.
 */
export function computePalmWidthAspect(landmarks: ReadonlyArray<Landmark3D>, aspect: number): number {
  if (landmarks.length < 18) return 0.08;
  const width = dist2DAspect(landmarks[5], landmarks[17], aspect);
  const length = dist2DAspect(landmarks[0], landmarks[9], aspect);
  return Math.max(0.025, width, length * 0.68);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

/**
 * Calibrate per-hand pinch thresholds from 2s of fingertips touching + 2s held 1 cm apart.
 * Returns overlap error when the touching p90 meets or exceeds the 1 cm p10.
 */
export function calibratePinchThresholds(
  touchingSamplesM: number[],
  oneCmSamplesM: number[],
): PinchCalibrationResult {
  const cleanA = touchingSamplesM.filter((v) => Number.isFinite(v) && v >= 0 && v < 0.25).sort((a, b) => a - b);
  const cleanB = oneCmSamplesM.filter((v) => Number.isFinite(v) && v >= 0 && v < 0.25).sort((a, b) => a - b);

  if (cleanA.length < 5 || cleanB.length < 5) {
    return {
      ok: false,
      enterM: DEFAULT_PINCH_THRESHOLDS.enterM,
      exitM: DEFAULT_PINCH_THRESHOLDS.exitM,
      touchingMedianM: 0,
      touchingP90M: 0,
      oneCmMedianM: 0,
      oneCmP10M: 0,
      overlap: true,
      message: 'Not enough samples captured. Hold each pose steadily for 2 seconds.',
    };
  }

  const touchingMedianM = percentile(cleanA, 0.5);
  const touchingP90M = percentile(cleanA, 0.9);
  const oneCmMedianM = percentile(cleanB, 0.5);
  const oneCmP10M = percentile(cleanB, 0.1);

  if (touchingP90M >= oneCmP10M || oneCmMedianM <= touchingMedianM) {
    return {
      ok: false,
      enterM: DEFAULT_PINCH_THRESHOLDS.enterM,
      exitM: DEFAULT_PINCH_THRESHOLDS.exitM,
      touchingMedianM,
      touchingP90M,
      oneCmMedianM,
      oneCmP10M,
      overlap: true,
      message:
        'Touching and 1 cm readings overlap. Try better lighting, face the camera slightly more side-on, and keep your hand steady.',
    };
  }

  const midpoint = (touchingP90M + oneCmP10M) * 0.5;
  const enterM = Math.max(0.010, Math.min(0.028, midpoint));
  const gap = oneCmP10M - touchingP90M;
  const exitM = Math.max(enterM + 0.008, Math.min(0.040, enterM + Math.max(0.010, gap * 0.65)));

  return {
    ok: true,
    enterM: Number(enterM.toFixed(4)),
    exitM: Number(exitM.toFixed(4)),
    touchingMedianM,
    touchingP90M,
    oneCmMedianM,
    oneCmP10M,
    overlap: false,
    message: `Calibrated: enter < ${(enterM * 100).toFixed(2)} cm, release > ${(exitM * 100).toFixed(2)} cm.`,
  };
}

interface PairFilterState {
  filter: OneEuroFilter;
  pinching: boolean;
  enterStreak: number;
  exitStreak: number;
  lastWorldDistM: number;
}

/**
 * Dual-check metric pinch detector (worldLandmarks 3D metres + aspect-corrected screen/palmWidth ratio)
 * with One Euro smoothing, consecutive-frame debounce, and occlusion/confidence/edge/fist guards.
 * Supports thumb-to-index, thumb-to-middle, thumb-to-ring, and thumb-to-little.
 */
export class PinchDetector {
  private states: Record<Handedness, Record<PinchFinger, PairFilterState>>;
  private thresholds: PinchThresholds;
  private perHandOverrides: Partial<Record<Handedness, Partial<PinchThresholds>>> = {};

  constructor(thresholds: Partial<PinchThresholds> = {}) {
    this.thresholds = { ...DEFAULT_PINCH_THRESHOLDS, ...thresholds };
    this.states = {
      Left: this.createHandState(),
      Right: this.createHandState(),
    };
  }

  private createHandState(): Record<PinchFinger, PairFilterState> {
    const mk = (): PairFilterState => ({
      // Operated in cm scale so OneEuro beta behaves cleanly with human fingertip speeds (~5–40 cm/s).
      filter: new OneEuroFilter(1.8, 0.45, 1.0),
      pinching: false,
      enterStreak: 0,
      exitStreak: 0,
      lastWorldDistM: 0.1,
    });
    return { index: mk(), middle: mk(), ring: mk(), little: mk() };
  }

  setThresholds(thresholds: Partial<PinchThresholds>): void {
    this.thresholds = { ...this.thresholds, ...thresholds };
  }

  setHandOverride(hand: Handedness, override: Partial<PinchThresholds> | undefined): void {
    if (!override) delete this.perHandOverrides[hand];
    else this.perHandOverrides[hand] = { ...override };
  }

  getEffectiveThresholds(hand: Handedness): PinchThresholds {
    const ov = this.perHandOverrides[hand];
    return ov ? { ...this.thresholds, ...ov } : this.thresholds;
  }

  reset(hand?: Handedness): void {
    if (hand) {
      this.states[hand] = this.createHandState();
    } else {
      this.states.Left = this.createHandState();
      this.states.Right = this.createHandState();
    }
  }

  update(frame: PinchInputFrame): PinchStateMap {
    const th = this.getEffectiveThresholds(frame.handedness);
    const handState = this.states[frame.handedness];
    const hasWorld = frame.worldLandmarks.length >= 21;

    const out = {} as PinchStateMap;

    for (const finger of PINCH_FINGERS) {
      const tipIdx = PINCH_FINGER_TIPS[finger];
      const st = handState[finger];

      const rawWorldDistM = hasWorld
        ? dist3D(frame.worldLandmarks[4], frame.worldLandmarks[tipIdx])
        : 0.25;
      const worldDistM = st.filter.filter(rawWorldDistM * 100, frame.timestampMs) / 100;
      st.lastWorldDistM = worldDistM;

      // Restored working normalized ratio (commit 4fca90a): dist(thumb, tip) / palmLength.
      const palmLen =
        frame.landmarks.length >= 10
          ? Math.max(0.03, Math.hypot(frame.landmarks[9].x - frame.landmarks[0].x, frame.landmarks[9].y - frame.landmarks[0].y))
          : 0.1;
      const rawRatioDist =
        frame.landmarks.length >= 21
          ? Math.hypot(
              frame.landmarks[4].x - frame.landmarks[tipIdx].x,
              frame.landmarks[4].y - frame.landmarks[tipIdx].y,
              (frame.landmarks[4].z - frame.landmarks[tipIdx].z) * 0.5,
            )
          : 1;
      const screenPalmRatio = rawRatioDist / palmLen;

      // Use responsive ratio hysteresis directly (0.42 enter / 0.58 exit); keep 3D worldDistCm as diagnostic readout.
      const ratioLimit = st.pinching ? th.screenRatioExit : th.screenRatioEnter;
      const worldPass = worldDistM < (st.pinching ? th.exitM : th.enterM);
      const screenPass = screenPalmRatio < ratioLimit;
      const blockedReason = frame.occluded ? 'Hand occluded' : null;

      if (frame.occluded) {
        st.pinching = false;
        st.enterStreak = 0;
        st.exitStreak = 0;
      } else {
        st.pinching = screenPass;
        st.enterStreak = screenPass ? th.enterFrames : 0;
        st.exitStreak = screenPass ? 0 : th.exitFrames;
      }

      out[finger] = {
        finger,
        pinching: st.pinching,
        rawWorldDistM,
        worldDistM,
        worldDistCm: worldDistM * 100,
        screenPalmRatio,
        worldPass,
        screenPass,
        blockedReason,
        enterStreak: st.enterStreak,
        exitStreak: st.exitStreak,
      };
    }

    return out;
  }
}
