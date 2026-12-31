/**
 * Unified 32-gesture classifier engine for JARVIS Spatial Studio.
 * Scoring formulation adapted from open-source-hands (MIT License, © 2026 abouchedidxcode).
 * Metric pinch gating enforced by src/tracking/pinchDetector.ts.
 */
import type {
  CalibrationSettings,
  GestureContext,
  GestureEvent,
  GestureName,
  GestureSnapshot,
  Handedness,
  HandGestureState,
  PendingGestureConfirm,
  TrackedHand,
  TwoHandRelation,
  Vec3,
} from '../types/spatial';
import { CATALOG_BY_ID, GESTURE_LABELS } from './gestureCatalog';
import { extractPoseFeatures, smoothstep, type HandPoseFeatures } from './poseFeatures';
import { dist2DAspect, PinchDetector, type PinchStateMap } from '../tracking/pinchDetector';

export { GESTURE_CATALOG, GESTURE_LABELS, CATALOG_BY_ID } from './gestureCatalog';

export const DEFAULT_CALIBRATION: CalibrationSettings = {
  // Diagnostic metric readout fields (not blocking pinch after real webcam feedback)
  pinchEnterM: 0.032,
  pinchExitM: 0.044,
  pinchScreenRatioEnter: 0.42,
  pinchScreenRatioExit: 0.58,
  perHandPinch: {},
  // Restored working ratio thresholds (commit 4fca90a)
  pinchEnterRatio: 0.42,
  pinchExitRatio: 0.58,
  curlThreshold: 0.48,
  extendThreshold: 0.58,
  smoothingMinCutoff: 1.8,
  smoothingBeta: 0.25,
  dwellMs: 140,
  cooldownMs: 380,
  swipeVelocityThreshold: 1.35,
  dominantHand: 'Right',
  cursorSensitivity: 1.2,
  gesturesEnabled: true,
  threeFingerDwellMs: 180,
  poseEnterScore: 0.62,
  poseExitScore: 0.42,
  poseMargin: 0.08,
  gestureRemap: {},
  disabledGestures: [],
  showPinchDebug: true,
};

type FingerRule = 'ext' | 'curl' | 'notcurl' | 'notext' | 'any';

interface PoseDef {
  id: GestureName;
  fingers: [FingerRule, FingerRule, FingerRule, FingerRule, FingerRule];
  extra?: (f: HandPoseFeatures, p: PinchStateMap | null) => number;
}

const deg = (d: number) => (d * Math.PI) / 180;
const angleBetween2 = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y)));

const lShapeScore = (f: HandPoseFeatures) => smoothstep(deg(28), deg(50), angleBetween2(f.thumbDir, f.pointDir));

const pinchScore = (_f: HandPoseFeatures, p: PinchStateMap | null, idx: 0 | 1 | 2 | 3): number => {
  const key = (['index', 'middle', 'ring', 'little'] as const)[idx];
  if (p) {
    if (p[key].pinching) return 1;
    return 1 - smoothstep(0.36, 0.56, p[key].screenPalmRatio);
  }
  return 0;
};

export const POSE_DEFS: readonly PoseDef[] = [
  { id: 'open_palm', fingers: ['ext', 'ext', 'ext', 'ext', 'ext'], extra: (f) => 0.75 + 0.25 * smoothstep(-0.3, 0.3, f.facing) },
  { id: 'fist', fingers: ['notext', 'curl', 'curl', 'curl', 'curl'], extra: (f) => 1 - 0.65 * smoothstep(0.5, 0.85, f.thumbOut) },
  { id: 'point', fingers: ['any', 'ext', 'curl', 'curl', 'curl'], extra: (f) => 1 - 0.55 * f.thumbOut * lShapeScore(f) },
  { id: 'two_finger', fingers: ['any', 'ext', 'ext', 'curl', 'curl'], extra: (f) => 1 - 0.55 * smoothstep(0.45, 0.85, f.thumbOut) },
  { id: 'lock_selection', fingers: ['ext', 'ext', 'ext', 'curl', 'curl'], extra: (f) => 0.75 + 0.25 * f.thumbOut },
  { id: 'three_finger', fingers: ['notext', 'ext', 'ext', 'ext', 'curl'] },
  { id: 'four_finger', fingers: ['curl', 'ext', 'ext', 'ext', 'ext'] },
  { id: 'thumbs_up', fingers: ['ext', 'curl', 'curl', 'curl', 'curl'], extra: (f) => smoothstep(0.35, 0.72, -f.thumbDir.y) },
  { id: 'thumbs_down', fingers: ['ext', 'curl', 'curl', 'curl', 'curl'], extra: (f) => smoothstep(0.35, 0.72, f.thumbDir.y) },
  { id: 'l_shape', fingers: ['ext', 'ext', 'curl', 'curl', 'curl'], extra: lShapeScore },
  { id: 'pinky_up', fingers: ['notext', 'curl', 'curl', 'curl', 'ext'] },
  { id: 'rock_sign', fingers: ['any', 'ext', 'curl', 'curl', 'ext'], extra: (f) => 1 - 0.35 * smoothstep(0.55, 0.9, f.thumbOut) },
  { id: 'call_sign', fingers: ['ext', 'curl', 'curl', 'curl', 'ext'] },
  { id: 'ok_sign', fingers: ['any', 'any', 'ext', 'ext', 'ext'], extra: (f, p) => pinchScore(f, p, 0) },
  { id: 'pinch', fingers: ['any', 'notcurl', 'any', 'any', 'any'], extra: (f, p) => pinchScore(f, p, 0) * (1 - 0.25 * (1 - smoothstep(0.35, 0.65, f.curl[2]))) },
  { id: 'pinch_middle', fingers: ['any', 'any', 'notcurl', 'any', 'any'], extra: (f, p) => pinchScore(f, p, 1) * smoothstep(0.025, 0.045, f.tipGapM[0]) },
  { id: 'pinch_ring', fingers: ['any', 'any', 'any', 'notcurl', 'any'], extra: (f, p) => pinchScore(f, p, 2) * smoothstep(0.025, 0.045, f.tipGapM[0]) },
  { id: 'pinch_little', fingers: ['any', 'any', 'any', 'any', 'notcurl'], extra: (f, p) => pinchScore(f, p, 3) * smoothstep(0.025, 0.045, f.tipGapM[0]) },
];

function ruleScore(rule: FingerRule, curl: number, thumbOut: number, isThumb: boolean): number {
  if (rule === 'any') return 1;
  const ext = isThumb ? thumbOut : 1 - smoothstep(0.30, 0.62, curl);
  const cur = isThumb ? 1 - thumbOut : smoothstep(0.48, 0.72, curl);
  switch (rule) {
    case 'ext': return ext;
    case 'curl': return cur;
    case 'notcurl': return 1 - cur;
    case 'notext': return 1 - ext;
  }
}

export function scorePose(def: PoseDef, f: HandPoseFeatures, p: PinchStateMap | null): number {
  let logSum = 0;
  let n = 0;
  let worst = 1;
  const add = (v: number) => {
    const c = Math.max(1e-4, v);
    logSum += Math.log(c);
    n += 1;
    if (c < worst) worst = c;
  };
  for (let i = 0; i < 5; i++) {
    const r = def.fingers[i];
    if (r !== 'any') add(ruleScore(r, f.curl[i], f.thumbOut, i === 0));
  }
  if (def.extra) add(def.extra(f, p));
  if (n === 0) return 0;
  const g = Math.sqrt(Math.exp(logSum / n) * worst);
  return Math.min(1, g * (0.93 + 0.01 * n));
}

export function scoreAllPoses(f: HandPoseFeatures, p: PinchStateMap | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const def of POSE_DEFS) {
    out[def.id] = Number(scorePose(def, f, p).toFixed(3));
  }
  return out;
}

/**
 * Legacy helper kept for backward compatibility with existing tests/callers.
 * Always enforces strict metric/aspect pinch gating — never loose ratios!
 */
export function classifyHandPose(
  hand: TrackedHand,
  currentlyPinching: boolean,
  cal: CalibrationSettings,
): { pose: GestureName; pinching: boolean; scores: Record<string, number> } {
  const aspect = hand.aspect ?? 16 / 9;
  const feat = extractPoseFeatures(hand.landmarks, hand.worldLandmarks, hand.handedness, aspect);
  // Restored responsive ratio hysteresis (commit 4fca90a): Priority 1 pinch!
  const pinchThreshold = currentlyPinching ? cal.pinchExitRatio : cal.pinchEnterRatio;
  const pinching = !hand.occluded && hand.pinchRatio < pinchThreshold;

  const scores = scoreAllPoses(feat, hand.pinches ?? null);
  if (pinching) {
    return { pose: 'pinch', pinching: true, scores };
  }
  let best: GestureName = 'none';
  let bestScore = 0;
  for (const def of POSE_DEFS) {
    const s = scores[def.id] ?? 0;
    if (s > bestScore) {
      bestScore = s;
      best = def.id;
    }
  }
  if (bestScore >= cal.poseEnterScore) {
    return { pose: best, pinching: false, scores };
  }
  return { pose: 'none', pinching: false, scores };
}

interface HandInternalState {
  pinching: boolean;
  wasPinching: boolean;
  pinchHoldStartMs: number;
  lastPinchStartMs: number;
  candidateGesture: GestureName;
  candidateSinceMs: number;
  activeGesture: GestureName;
  rawPoseWinner: GestureName;
  lastAcceptedAtMs: number;
  acceptedFlashUntilMs: number;
  lastFeat: HandPoseFeatures | null;
  palmHistory: Array<{ x: number; y: number; size: number; roll: number; facing: number; t: number }>;
  facingHistory: Array<{ x: number; y: number; facing: number; t: number }>;
  indexTrail: Array<{ x: number; y: number; t: number }>;
  lastMotionMs: Record<string, number>;
}

function createHandInternal(): HandInternalState {
  return {
    pinching: false,
    wasPinching: false,
    pinchHoldStartMs: -10000,
    lastPinchStartMs: -10000,
    candidateGesture: 'none',
    candidateSinceMs: 0,
    activeGesture: 'none',
    rawPoseWinner: 'none',
    lastAcceptedAtMs: -10000,
    acceptedFlashUntilMs: 0,
    lastFeat: null,
    palmHistory: [],
    facingHistory: [],
    indexTrail: [],
    lastMotionMs: {},
  };
}

/** Detect closed circle traced by index fingertip (at least ~300° winding, round aspect). */
function detectCircleTrail(trail: Array<{ x: number; y: number; t: number }>, aspect: number): boolean {
  if (trail.length < 10) return false;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of trail) {
    const px = p.x * aspect;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const radius = (w + h) * 0.25;
  if (radius < 0.055) return false;
  const ratio = Math.min(w, h) / Math.max(w, h, 1e-4);
  if (ratio < 0.55) return false;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  let totalAng = 0;
  let prevAng = Math.atan2(trail[0].y - cy, trail[0].x * aspect - cx);
  for (let i = 1; i < trail.length; i++) {
    const ang = Math.atan2(trail[i].y - cy, trail[i].x * aspect - cx);
    let da = ang - prevAng;
    if (da > Math.PI) da -= Math.PI * 2;
    if (da < -Math.PI) da += Math.PI * 2;
    totalAng += da;
    prevAng = ang;
  }
  return Math.abs(totalAng) >= Math.PI * 1.65;
}

/** Two-index crossing X check (segment distance between 5–8 of both hands). */
function areIndexFingersCrossed(a: TrackedHand, b: TrackedHand, aspect: number): boolean {
  if (a.landmarks.length < 9 || b.landmarks.length < 9) return false;
  const ax1 = a.landmarks[5].x * aspect, ay1 = a.landmarks[5].y;
  const ax2 = a.landmarks[8].x * aspect, ay2 = a.landmarks[8].y;
  const bx1 = b.landmarks[5].x * aspect, by1 = b.landmarks[5].y;
  const bx2 = b.landmarks[8].x * aspect, by2 = b.landmarks[8].y;

  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  const intersects =
    ccw(ax1, ay1, bx1, by1, bx2, by2) !== ccw(ax2, ay2, bx1, by1, bx2, by2) &&
    ccw(ax1, ay1, ax2, ay2, bx1, by1) !== ccw(ax1, ay1, ax2, ay2, bx2, by2);
  if (intersects) return true;
  // Also allow close midpoint overlap
  const amx = (ax1 + ax2) * 0.5, amy = (ay1 + ay2) * 0.5;
  const bmx = (bx1 + bx2) * 0.5, bmy = (by1 + by2) * 0.5;
  return Math.hypot(amx - bmx, amy - bmy) < 0.045;
}

export class GestureEngine {
  private states: Record<Handedness, HandInternalState> = {
    Left: createHandInternal(),
    Right: createHandInternal(),
  };
  private internalPinch = new PinchDetector();
  private prevTwoHand: { distance: number; midpoint: Vec3; angleRad: number } | null = null;
  private twoHandCandidate: { id: GestureName; sinceMs: number } | null = null;
  private lastTwoHandEmitMs: Record<string, number> = {};
  // Baselines for the new two-hand gestures (reset on tracking loss / pose break)
  private indexZoomBase: { baseDist: number; prevDist: number; stableFrames: number } | null = null;
  private fistsBase: { baseDist: number; stableFrames: number; firedExplode: boolean; firedReassemble: boolean } | null = null;
  private openPalmsBase: { baseDist: number; stableFrames: number; firedReveal: boolean } | null = null;
  private lFrameBase: { leftLen: number; rightLen: number; stableFrames: number; fired: boolean } | null = null;
  private pendingConfirm: PendingGestureConfirm | null = null;
  private eventCounter = 0;
  private lastEvent: GestureEvent | null = null;
  private calibration: CalibrationSettings;
  private context: GestureContext = 'idle';
  private lastSeenContext: GestureContext = 'idle';

  constructor(calibration: CalibrationSettings = DEFAULT_CALIBRATION) {
    this.calibration = { ...calibration };
    this.syncPinchDetector();
  }

  private syncPinchDetector(): void {
    this.internalPinch.setThresholds({
      enterM: this.calibration.pinchEnterM,
      exitM: this.calibration.pinchExitM,
      screenRatioEnter: this.calibration.pinchEnterRatio,
      screenRatioExit: this.calibration.pinchExitRatio,
    });
    this.internalPinch.setHandOverride('Left', this.calibration.perHandPinch?.Left);
    this.internalPinch.setHandOverride('Right', this.calibration.perHandPinch?.Right);
  }

  setCalibration(calibration: CalibrationSettings): void {
    this.calibration = { ...calibration };
    this.syncPinchDetector();
  }

  getCalibration(): CalibrationSettings {
    return { ...this.calibration };
  }

  setContext(context: GestureContext): void {
    this.context = context;
  }

  getContext(): GestureContext {
    return this.context;
  }

  isDisabled(gesture: GestureName): boolean {
    return this.calibration.disabledGestures?.includes(gesture) ?? false;
  }

  resolveAction(gesture: GestureName): string {
    return (
      this.calibration.gestureRemap?.[gesture] ||
      CATALOG_BY_ID[gesture]?.defaultAction ||
      GESTURE_LABELS[gesture]
    );
  }

  reset(): void {
    this.states.Left = createHandInternal();
    this.states.Right = createHandInternal();
    this.internalPinch.reset();
    this.prevTwoHand = null;
    this.twoHandCandidate = null;
    this.indexZoomBase = null;
    this.fistsBase = null;
    this.openPalmsBase = null;
    this.lFrameBase = null;
    this.pendingConfirm = null;
    this.lastEvent = null;
  }

  update(hands: TrackedHand[], timestampMs: number, contextOverride?: GestureContext): GestureSnapshot {
    const cal = this.calibration;
    const ctx = contextOverride ?? this.context;
    if (ctx !== this.lastSeenContext) {
      // Capture fresh baseline when entering/leaving assembly_explode, dragging, or sketching.
      this.fistsBase = null;
      this.indexZoomBase = null;
      this.openPalmsBase = null;
      this.lFrameBase = null;
      this.lastSeenContext = ctx;
    }
    const handStates: Partial<Record<Handedness, HandGestureState>> = {};
    const seen = new Set<Handedness>();

    // Expire pending destructive confirmation after 4.5s
    if (this.pendingConfirm && timestampMs > this.pendingConfirm.expiresAtMs) {
      this.pendingConfirm = null;
    }

    for (const hand of hands) {
      seen.add(hand.handedness);
      const st = this.states[hand.handedness];
      const aspect = hand.aspect ?? 16 / 9;
      const feat = extractPoseFeatures(hand.landmarks, hand.worldLandmarks, hand.handedness, aspect);
      st.lastFeat = feat;
      const reliableHand = !hand.occluded && hand.score >= 0.55 && !hand.outOfFrame;

      const pinches =
        hand.pinches ??
        this.internalPinch.update({
          handedness: hand.handedness,
          score: hand.score,
          landmarks: hand.landmarks,
          worldLandmarks: hand.worldLandmarks,
          aspect,
          occluded: hand.occluded,
          isFist: feat.isFist,
          timestampMs,
        });

      // Priority 1: Immediate responsive ratio pinch (commit 4fca90a)
      const ratioLimit = st.pinching ? cal.pinchExitRatio : cal.pinchEnterRatio;
      const pinchingNow = !hand.occluded && (pinches.index.pinching || hand.pinchRatio < ratioLimit);
      const justStartedPinch = pinchingNow && !st.wasPinching;
      const justReleasedPinch = !pinchingNow && st.wasPinching;
      st.wasPinching = pinchingNow;
      st.pinching = pinchingNow;

      // Double-pinch & Duplicate-by-pinch-and-flick tracking
      let instantMotion: GestureName | null = null;
      if (justStartedPinch) {
        st.pinchHoldStartMs = timestampMs;
        if (
          ctx === 'idle' &&
          !this.isDisabled('double_pinch') &&
          timestampMs - st.lastPinchStartMs <= 450 &&
          timestampMs - (st.lastMotionMs.double_pinch ?? -10000) > 550
        ) {
          instantMotion = 'double_pinch';
          st.lastMotionMs.double_pinch = timestampMs;
          st.lastPinchStartMs = -10000;
        } else {
          st.lastPinchStartMs = timestampMs;
        }
      } else if (
        justReleasedPinch &&
        reliableHand &&
        (ctx === 'idle' || ctx === 'selecting') &&
        !this.isDisabled('duplicate_flick') &&
        timestampMs - st.pinchHoldStartMs >= 80 &&
        timestampMs - (st.lastMotionMs.duplicate_flick ?? -10000) > 650 &&
        st.palmHistory.length >= 2
      ) {
        // Check quick upward flick velocity (negative Y in normalized screen space!)
        const recent = st.palmHistory.find((p) => timestampMs - p.t <= 160) ?? st.palmHistory[0];
        const dtSec = Math.max(0.02, (timestampMs - recent.t) / 1000);
        const vy = (hand.palmCenter.y - recent.y) / dtSec;
        if (vy < -0.75) {
          instantMotion = 'duplicate_flick';
          st.lastMotionMs.duplicate_flick = timestampMs;
          st.pinchHoldStartMs = -10000;
        }
      }

      // Unified single-hand pose scoring with clear-winner margin & hysteresis
      const scores = scoreAllPoses(feat, pinches);
      let bestPose: GestureName = 'none';
      let bestScore = 0;
      let runnerUpScore = 0;

      for (const def of POSE_DEFS) {
        if (this.isDisabled(def.id)) continue;
        const allowedContexts = CATALOG_BY_ID[def.id]?.contexts;
        if (allowedContexts && !allowedContexts.includes(ctx)) continue;
        const s = scores[def.id] ?? 0;
        if (s > bestScore) {
          runnerUpScore = bestScore;
          bestScore = s;
          bestPose = def.id;
        } else if (s > runnerUpScore) {
          runnerUpScore = s;
        }
      }

      const margin = Math.max(0, bestScore - runnerUpScore);
      st.rawPoseWinner = bestScore >= cal.poseEnterScore ? bestPose : 'none';
      const curPose = st.activeGesture;
      const curScore = curPose !== 'none' ? scores[curPose] ?? 0 : 0;

      let targetPose: GestureName = curPose;
      if (curPose !== 'none' && curScore < cal.poseExitScore) {
        targetPose = 'none';
      }
      if (pinchingNow && !this.isDisabled('pinch')) {
        targetPose = 'pinch';
      } else if (
        bestPose !== 'none' &&
        bestScore >= cal.poseEnterScore &&
        bestPose !== curPose &&
        margin >= Math.min(0.05, cal.poseMargin * 0.7) &&
        (curPose === 'none' || bestScore > curScore + cal.poseMargin)
      ) {
        targetPose = bestPose;
      }

      // Guard state-changing new pose lock_selection against low-confidence/occluded/clipped hands
      if (targetPose === 'lock_selection' && !reliableHand) {
        targetPose = curPose === 'lock_selection' ? 'none' : curPose;
      }

      // Context safety: during dragging, block everything except drag continuation, fist_twist, open_palm cancel, thumbs confirm/reject
      if (
        ctx === 'dragging' &&
        targetPose !== 'none' &&
        targetPose !== 'pinch' &&
        targetPose !== 'fist' &&
        targetPose !== 'open_palm' &&
        targetPose !== 'thumbs_up' &&
        targetPose !== 'thumbs_down'
      ) {
        targetPose = curPose;
      }

      // Record palm motion history (~280 ms window) & wrist-flip facing history (~950 ms window)
      if (!hand.occluded) {
        st.palmHistory.push({
          x: hand.palmCenter.x,
          y: hand.palmCenter.y,
          size: feat.palmLength,
          roll: feat.roll,
          facing: feat.facing,
          t: timestampMs,
        });
        while (st.palmHistory.length > 0 && timestampMs - st.palmHistory[0].t > 280) {
          st.palmHistory.shift();
        }
        if (feat.openness > 0.72) {
          st.facingHistory.push({ x: hand.palmCenter.x, y: hand.palmCenter.y, facing: feat.facing, t: timestampMs });
          while (st.facingHistory.length > 0 && timestampMs - st.facingHistory[0].t > 950) {
            st.facingHistory.shift();
          }
        } else {
          st.facingHistory = [];
        }
      }

      // NEW #10: toggle_precision_grid — stationary flat hand rotating wrist palm-down <-> palm-up
      if (
        reliableHand &&
        !instantMotion &&
        !pinchingNow &&
        ctx !== 'dragging' &&
        !this.isDisabled('toggle_precision_grid') &&
        st.facingHistory.length >= 4 &&
        timestampMs - (st.lastMotionMs.toggle_precision_grid ?? -10000) > 900
      ) {
        const firstF = st.facingHistory[0];
        const lastF = st.facingHistory[st.facingHistory.length - 1];
        const dtMs = lastF.t - firstF.t;
        const drift = Math.hypot(lastF.x - firstF.x, lastF.y - firstF.y);
        const flipped =
          (firstF.facing <= -0.25 && lastF.facing >= 0.25) ||
          (firstF.facing >= 0.25 && lastF.facing <= -0.25);
        if (dtMs >= 100 && drift < 0.08 && flipped) {
          instantMotion = 'toggle_precision_grid';
          st.lastMotionMs.toggle_precision_grid = timestampMs;
          st.facingHistory = [];
        }
      }

      // Dynamic motions: swipe L/R/U/D, push/pull, fist twist, circle draw
      if (!hand.occluded && !instantMotion && st.palmHistory.length >= 3) {
        const first = st.palmHistory[0];
        const last = st.palmHistory[st.palmHistory.length - 1];
        const dtSec = (last.t - first.t) / 1000;

        if (dtSec >= 0.08 && hands.length < 2 && ctx === 'idle' && targetPose === 'open_palm' && !pinchingNow) {
          const vx = (last.x - first.x) / dtSec;
          const vy = (last.y - first.y) / dtSec;
          const speed = Math.hypot(vx, vy);
          const sizeRate = (last.size - first.size) / Math.max(0.01, first.size * dtSec);

          if (speed >= cal.swipeVelocityThreshold && timestampMs - (st.lastMotionMs.swipe ?? -10000) > cal.cooldownMs * 1.5) {
            if (Math.abs(vx) >= Math.abs(vy) * 1.35) {
              const dir: GestureName = vx > 0 ? 'swipe_right' : 'swipe_left';
              if (!this.isDisabled(dir)) instantMotion = dir;
            } else if (Math.abs(vy) >= Math.abs(vx) * 1.35) {
              const dir: GestureName = vy > 0 ? 'swipe_down' : 'swipe_up';
              if (!this.isDisabled(dir)) instantMotion = dir;
            }
            if (instantMotion) {
              st.lastMotionMs.swipe = timestampMs;
              st.palmHistory = [];
            }
          } else if (
            Math.abs(sizeRate) >= 1.4 &&
            speed < 0.7 &&
            timestampMs - (st.lastMotionMs.pushpull ?? -10000) > 700
          ) {
            const pp: GestureName = sizeRate > 0 ? 'push_in' : 'pull_out';
            if (!this.isDisabled(pp)) {
              instantMotion = pp;
              st.lastMotionMs.pushpull = timestampMs;
              st.palmHistory = [];
            }
          }
        }

        // Fist twist while dragging or holding fist
        if (!instantMotion && st.activeGesture === 'fist' && !this.isDisabled('fist_twist') && dtSec >= 0.08) {
          let dRoll = last.roll - first.roll;
          if (dRoll > Math.PI) dRoll -= Math.PI * 2;
          if (dRoll < -Math.PI) dRoll += Math.PI * 2;
          if (Math.abs(dRoll) > 0.35 && timestampMs - (st.lastMotionMs.fist_twist ?? -10000) > 180) {
            instantMotion = 'fist_twist';
            st.lastMotionMs.fist_twist = timestampMs;
          }
        }
      }

      // Circle drawn with index tip
      if ((ctx === 'idle' || ctx === 'sketching') && targetPose === 'point' && !hand.occluded && !this.isDisabled('circle_draw')) {
        st.indexTrail.push({ x: hand.indexTip.x, y: hand.indexTip.y, t: timestampMs });
        while (st.indexTrail.length > 0 && timestampMs - st.indexTrail[0].t > 1200) st.indexTrail.shift();
        if (timestampMs - (st.lastMotionMs.circle_draw ?? -10000) > 900 && detectCircleTrail(st.indexTrail, aspect)) {
          instantMotion = 'circle_draw';
          st.lastMotionMs.circle_draw = timestampMs;
          st.indexTrail = [];
        }
      } else {
        st.indexTrail = [];
      }

      // Hold-time & cooldown state machine for static poses
      const entry = targetPose !== 'none' ? CATALOG_BY_ID[targetPose] : undefined;
      const requiredHold =
        targetPose === 'none'
          ? 90
          : entry?.holdMs ?? cal.dwellMs;
      const requiredCooldown = entry?.cooldownMs ?? cal.cooldownMs;

      if (targetPose !== st.candidateGesture) {
        st.candidateGesture = targetPose;
        st.candidateSinceMs = timestampMs;
      }

      const elapsed = Math.max(0, timestampMs - st.candidateSinceMs);
      const dwellProgress = targetPose === 'none' ? 0 : Math.min(1, elapsed / Math.max(16, requiredHold));

      if (targetPose !== st.activeGesture) {
        const canAccept =
          targetPose === 'none' ||
          (elapsed >= requiredHold && timestampMs - st.lastAcceptedAtMs >= requiredCooldown);
        if (canAccept) {
          st.activeGesture = targetPose;
          if (targetPose !== 'none' && !instantMotion) {
            // Confirm or cancel pending destructive gesture via thumbs_up / thumbs_down / open_palm
            if (this.pendingConfirm) {
              if (targetPose === this.pendingConfirm.gesture) {
                // ignore repeat
              } else if (targetPose === 'thumbs_up') {
                const confirmed = this.pendingConfirm;
                this.pendingConfirm = null;
                this.emitEvent(confirmed.gesture, hand.handedness, timestampMs, cal.gesturesEnabled, false);
              } else if (targetPose === 'thumbs_down' || targetPose === 'open_palm') {
                this.pendingConfirm = null;
                this.emitEvent(targetPose, hand.handedness, timestampMs, cal.gesturesEnabled, false);
              }
            } else if (!(hands.length === 2 && targetPose === 'open_palm')) {
              // Suppress one-hand open_palm cancel event while both hands are open (avoid clobbering two-hand reveal/reset).
              this.emitEvent(targetPose, hand.handedness, timestampMs, cal.gesturesEnabled, false);
            }
            st.lastAcceptedAtMs = timestampMs;
            st.acceptedFlashUntilMs = timestampMs + 340;
          }
        }
      }

      if (instantMotion) {
        st.acceptedFlashUntilMs = timestampMs + 380;
        this.emitEvent(instantMotion, hand.handedness, timestampMs, cal.gesturesEnabled, false);
      }

      const pendingLabel =
        targetPose !== 'none' && targetPose !== st.activeGesture
          ? `${GESTURE_LABELS[targetPose]} → ${this.resolveAction(targetPose)}`
          : undefined;

      handStates[hand.handedness] = {
        handedness: hand.handedness,
        rawGesture: instantMotion ?? bestPose,
        activeGesture: instantMotion ?? st.activeGesture,
        candidateGesture: targetPose !== st.activeGesture ? targetPose : undefined,
        pendingActionLabel: pendingLabel,
        dwellProgress,
        pinching: st.pinching,
        scores,
        winnerMargin: Number(margin.toFixed(3)),
        acceptedFlashMs: Math.max(0, st.acceptedFlashUntilMs - timestampMs),
      };
    }

    // Reset absent hands
    for (const side of ['Left', 'Right'] as const) {
      if (!seen.has(side)) {
        this.states[side] = createHandInternal();
        this.internalPinch.reset(side);
      }
    }

    // Two-hand gestures (25–40)
    let twoHand: TwoHandRelation | null = null;
    let dominantGesture: GestureName = 'none';
    let cameraZoomDelta = 0;
    let previewCue: GestureSnapshot['previewCue'] = null;
    const leftHand = hands.find((h) => h.handedness === 'Left');
    const rightHand = hands.find((h) => h.handedness === 'Right');

    if (leftHand && rightHand) {
      const aspect = leftHand.aspect ?? rightHand.aspect ?? 16 / 9;
      const bothReliable =
        !leftHand.occluded &&
        !rightHand.occluded &&
        leftHand.score >= 0.55 &&
        rightHand.score >= 0.55 &&
        !leftHand.outOfFrame &&
        !rightHand.outOfFrame;

      const lx = leftHand.pinchPoint.x;
      const ly = leftHand.pinchPoint.y;
      const lz = leftHand.pinchPoint.z;
      const rx = rightHand.pinchPoint.x;
      const ry = rightHand.pinchPoint.y;
      const rz = rightHand.pinchPoint.z;
      const distance = Math.hypot((rx - lx) * aspect, ry - ly, (rz - lz) * aspect);
      const midpoint: Vec3 = [(lx + rx) * 0.5, (ly + ry) * 0.5, (lz + rz) * 0.5];
      const angleRad = Math.atan2(ry - ly, (rx - lx) * aspect);

      const ls = this.states.Left;
      const rs = this.states.Right;
      const lf = ls.lastFeat;
      const rf = rs.lastFeat;

      const bothPinching = ls.pinching && rs.pinching;
      // Use true 3D curl fist flag so ratio pinch doesn't swallow two-hand explode/reassemble!
      const bothFists = Boolean(lf?.isFist && rf?.isFist);
      const leftOpen = ls.rawPoseWinner === 'open_palm' || ls.activeGesture === 'open_palm';
      const rightOpen = rs.rawPoseWinner === 'open_palm' || rs.activeGesture === 'open_palm';
      const bothOpen = leftOpen && rightOpen;
      const leftPoint = ls.rawPoseWinner === 'point' || ls.activeGesture === 'point';
      const rightPoint = rs.rawPoseWinner === 'point' || rs.activeGesture === 'point';
      const bothPoint = leftPoint && rightPoint && !bothPinching;
      const leftL = ls.rawPoseWinner === 'l_shape' || ls.activeGesture === 'l_shape';
      const rightL = rs.rawPoseWinner === 'l_shape' || rs.activeGesture === 'l_shape';
      const bothL = leftL && rightL;
      const palmDist = dist2DAspect(leftHand.palmCenter, rightHand.palmCenter, aspect);
      const indexDist = dist2DAspect(leftHand.indexTip, rightHand.indexTip, aspect);

      // NEW #1 & #2: Two-index camera zoom in / zoom out (continuous, baseline-relative, zero arm jump)
      if (
        bothReliable &&
        bothPoint &&
        ctx !== 'dragging' &&
        ctx !== 'sketching' &&
        !areIndexFingersCrossed(leftHand, rightHand, aspect)
      ) {
        if (!this.indexZoomBase) {
          this.indexZoomBase = { baseDist: indexDist, prevDist: indexDist, stableFrames: 1 };
        } else if (this.indexZoomBase.stableFrames < 3) {
          this.indexZoomBase.stableFrames += 1;
          this.indexZoomBase.baseDist = (this.indexZoomBase.baseDist + indexDist) * 0.5;
          this.indexZoomBase.prevDist = indexDist;
        } else {
          const fromBase = indexDist - this.indexZoomBase.baseDist;
          const step = indexDist - this.indexZoomBase.prevDist;
          this.indexZoomBase.prevDist = indexDist;
          if (Math.abs(fromBase) > 0.025 && Math.abs(step) > 0.002) {
            if (step < 0 && !this.isDisabled('camera_zoom_in')) {
              cameraZoomDelta = Math.min(0.18, Math.abs(step) * 1.4);
              dominantGesture = 'camera_zoom_in';
              previewCue = { kind: 'zoom', label: 'Zoom IN' };
            } else if (step > 0 && !this.isDisabled('camera_zoom_out')) {
              cameraZoomDelta = -Math.min(0.18, Math.abs(step) * 1.4);
              dominantGesture = 'camera_zoom_out';
              previewCue = { kind: 'zoom', label: 'Zoom OUT' };
            }
          }
        }
      } else {
        this.indexZoomBase = null;
      }

      // NEW #3 & #4: Explode / Reassemble assembly (true 3D both fists apart / together, baseline-relative)
      if (bothReliable && bothFists && ctx !== 'dragging' && ctx !== 'sketching') {
        if (!this.fistsBase) {
          this.fistsBase = { baseDist: palmDist, stableFrames: 1, firedExplode: false, firedReassemble: false };
        } else if (this.fistsBase.stableFrames < 2) {
          this.fistsBase.stableFrames += 1;
          this.fistsBase.baseDist = (this.fistsBase.baseDist + palmDist) * 0.5;
        } else {
          const d = palmDist - this.fistsBase.baseDist;
          if (
            d > 0.14 &&
            !this.fistsBase.firedExplode &&
            ctx !== 'assembly_explode' &&
            !this.isDisabled('explode_assembly') &&
            timestampMs - (this.lastTwoHandEmitMs.explode_assembly ?? -10000) >= 900
          ) {
            this.fistsBase.firedExplode = true;
            this.lastTwoHandEmitMs.explode_assembly = timestampMs;
            this.emitEvent('explode_assembly', 'Both', timestampMs, cal.gesturesEnabled, false);
            dominantGesture = 'explode_assembly';
            previewCue = { kind: 'explode', label: 'Explode assembly' };
          } else if (
            d < -0.14 &&
            !this.fistsBase.firedReassemble &&
            ctx === 'assembly_explode' &&
            !this.isDisabled('reassemble_assembly') &&
            timestampMs - (this.lastTwoHandEmitMs.reassemble_assembly ?? -10000) >= 900
          ) {
            this.fistsBase.firedReassemble = true;
            this.lastTwoHandEmitMs.reassemble_assembly = timestampMs;
            this.emitEvent('reassemble_assembly', 'Both', timestampMs, cal.gesturesEnabled, false);
            dominantGesture = 'reassemble_assembly';
            previewCue = { kind: 'explode', label: 'Reassemble assembly' };
          }
        }
      } else {
        this.fistsBase = null;
      }

      // NEW #7: Show all / exit isolation — both open palms moving OUTWARD apart (distinct from static both_palms_open)
      let openPalmsRevealed = false;
      if (bothReliable && bothOpen && ctx !== 'dragging' && ctx !== 'sketching') {
        if (!this.openPalmsBase) {
          this.openPalmsBase = { baseDist: palmDist, stableFrames: 1, firedReveal: false };
        } else if (this.openPalmsBase.stableFrames < 2) {
          this.openPalmsBase.stableFrames += 1;
          this.openPalmsBase.baseDist = (this.openPalmsBase.baseDist + palmDist) * 0.5;
        } else {
          const spread = palmDist - this.openPalmsBase.baseDist;
          if (spread > 0.12 && !this.openPalmsBase.firedReveal && !this.isDisabled('show_all_objects')) {
            openPalmsRevealed = true;
            if (timestampMs - (this.lastTwoHandEmitMs.show_all_objects ?? -10000) >= 900) {
              this.openPalmsBase.firedReveal = true;
              this.lastTwoHandEmitMs.show_all_objects = timestampMs;
              this.emitEvent('show_all_objects', 'Both', timestampMs, cal.gesturesEnabled, false);
              dominantGesture = 'show_all_objects';
              previewCue = { kind: 'isolate', label: 'Show all / restore' };
            }
          }
        }
      } else {
        this.openPalmsBase = null;
      }

      // NEW #8: Section view toggle — both L-frame + one hand pulls back in depth while other stays fixed
      let lFrameDepthTriggered = false;
      if (bothReliable && bothL && lf && rf && ctx !== 'dragging' && ctx !== 'sketching') {
        if (!this.lFrameBase) {
          this.lFrameBase = { leftLen: lf.palmLength, rightLen: rf.palmLength, stableFrames: 1, fired: false };
        } else if (this.lFrameBase.stableFrames < 2) {
          this.lFrameBase.stableFrames += 1;
          this.lFrameBase.leftLen = (this.lFrameBase.leftLen + lf.palmLength) * 0.5;
          this.lFrameBase.rightLen = (this.lFrameBase.rightLen + rf.palmLength) * 0.5;
        } else {
          const lRatio = Math.abs(lf.palmLength - this.lFrameBase.leftLen) / Math.max(0.02, this.lFrameBase.leftLen);
          const rRatio = Math.abs(rf.palmLength - this.lFrameBase.rightLen) / Math.max(0.02, this.lFrameBase.rightLen);
          const oneMovedInDepth =
            (lRatio >= 0.18 && rRatio <= 0.10) ||
            (rRatio >= 0.18 && lRatio <= 0.10);
          if (oneMovedInDepth && !this.lFrameBase.fired && !this.isDisabled('section_view_toggle')) {
            lFrameDepthTriggered = true;
            if (timestampMs - (this.lastTwoHandEmitMs.section_view_toggle ?? -10000) >= 950) {
              this.lFrameBase.fired = true;
              this.lastTwoHandEmitMs.section_view_toggle = timestampMs;
              this.emitEvent('section_view_toggle', 'Both', timestampMs, cal.gesturesEnabled, false);
              dominantGesture = 'section_view_toggle';
              previewCue = { kind: 'section', label: 'Toggle section plane' };
            }
          }
        }
      } else {
        this.lFrameBase = null;
      }

      // Discrete two-hand poses (held)
      const isolateCombo = (leftPoint && rightOpen) || (rightPoint && leftOpen);
      let twoPose: GestureName | null = null;
      if (bothReliable && (ctx === 'idle' || ctx === 'selecting')) {
        if (bothPoint && areIndexFingersCrossed(leftHand, rightHand, aspect) && !this.isDisabled('cross_index_delete')) {
          twoPose = 'cross_index_delete';
        } else if (isolateCombo && !this.isDisabled('isolate_selection')) {
          twoPose = 'isolate_selection';
          previewCue = { kind: 'isolate', label: 'Hold → Isolate selection' };
        } else if (bothOpen && !openPalmsRevealed && palmDist < 0.16 && !this.isDisabled('palms_together')) {
          twoPose = 'palms_together';
        } else if (bothOpen && !openPalmsRevealed && !this.isDisabled('both_palms_open')) {
          twoPose = 'both_palms_open';
        } else if (bothL && !lFrameDepthTriggered && !this.isDisabled('both_l_frame')) {
          twoPose = 'both_l_frame';
        }
      }

      if (twoPose) {
        if (!this.twoHandCandidate || this.twoHandCandidate.id !== twoPose) {
          this.twoHandCandidate = { id: twoPose, sinceMs: timestampMs };
        }
        const entry = CATALOG_BY_ID[twoPose];
        const needHold = entry?.holdMs ?? 300;
        const needCd = entry?.cooldownMs ?? 900;
        if (
          timestampMs - this.twoHandCandidate.sinceMs >= needHold &&
          timestampMs - (this.lastTwoHandEmitMs[twoPose] ?? -10000) >= needCd
        ) {
          this.lastTwoHandEmitMs[twoPose] = timestampMs;
          if (entry?.destructive && entry.requiresConfirm) {
            this.pendingConfirm = {
              gesture: twoPose,
              action: this.resolveAction(twoPose),
              label: `Confirm ${this.resolveAction(twoPose)}? Show Thumbs Up (or Thumbs Down to cancel).`,
              expiresAtMs: timestampMs + 4500,
            };
            this.emitEvent(twoPose, 'Both', timestampMs, cal.gesturesEnabled, true);
          } else {
            this.emitEvent(twoPose, 'Both', timestampMs, cal.gesturesEnabled, false);
          }
          dominantGesture = twoPose;
        }
      } else {
        this.twoHandCandidate = null;
      }

      // Continuous two-hand pinch scale / rotate / pan (kept distinct from two-index zoom & two-fist explode!)
      if (this.prevTwoHand && bothPinching && !bothFists) {
        const deltaDistance = distance - this.prevTwoHand.distance;
        const deltaMidpoint: Vec3 = [
          midpoint[0] - this.prevTwoHand.midpoint[0],
          midpoint[1] - this.prevTwoHand.midpoint[1],
          midpoint[2] - this.prevTwoHand.midpoint[2],
        ];
        let deltaAngleRad = angleRad - this.prevTwoHand.angleRad;
        if (deltaAngleRad > Math.PI) deltaAngleRad -= Math.PI * 2;
        if (deltaAngleRad < -Math.PI) deltaAngleRad += Math.PI * 2;

        twoHand = { distance, midpoint, angleRad, deltaDistance, deltaMidpoint, deltaAngleRad, active: true };

        const midMove = Math.hypot(deltaMidpoint[0], deltaMidpoint[1]);
        if (Math.abs(deltaDistance) > 0.008 && !this.isDisabled('two_hand_scale')) {
          dominantGesture = 'two_hand_scale';
        } else if (Math.abs(deltaAngleRad) > 0.045 && !this.isDisabled('two_hand_rotate')) {
          dominantGesture = 'two_hand_rotate';
        } else if (midMove > 0.01 && !this.isDisabled('two_hand_pan')) {
          dominantGesture = 'two_hand_pan';
        } else {
          dominantGesture = 'two_hand_transform';
        }
      } else {
        twoHand = {
          distance,
          midpoint,
          angleRad,
          deltaDistance: 0,
          deltaMidpoint: [0, 0, 0],
          deltaAngleRad: 0,
          active: false,
        };
      }
      this.prevTwoHand = { distance, midpoint, angleRad };
    } else {
      this.prevTwoHand = null;
      this.twoHandCandidate = null;
      this.indexZoomBase = null;
      this.fistsBase = null;
      this.openPalmsBase = null;
      this.lFrameBase = null;
    }

    if (dominantGesture === 'none') {
      const domState = handStates[cal.dominantHand] ?? handStates.Right ?? handStates.Left;
      dominantGesture = domState?.activeGesture ?? 'none';
    }

    return {
      hands,
      handStates,
      dominantGesture,
      context: ctx,
      twoHand,
      cameraZoomDelta,
      previewCue,
      lastEvent: this.lastEvent,
      pendingConfirm: this.pendingConfirm,
    };
  }

  private emitEvent(
    gesture: GestureName,
    hand: Handedness | 'Both',
    timestampMs: number,
    accepted: boolean,
    pendingConfirm: boolean,
  ): void {
    this.lastEvent = {
      id: ++this.eventCounter,
      gesture,
      action: this.resolveAction(gesture),
      hand,
      timestampMs,
      accepted,
      pendingConfirm,
      reason: accepted ? (pendingConfirm ? 'Awaiting thumbs up confirmation' : undefined) : 'Gestures paused',
    };
  }
}
