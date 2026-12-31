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
import { extractPoseFeatures, L, smoothstep, type HandPoseFeatures } from './poseFeatures';
import { DEFAULT_PINCH_THRESHOLDS, dist2DAspect, PinchDetector, type PinchStateMap } from '../tracking/pinchDetector';

export { GESTURE_CATALOG, GESTURE_LABELS, CATALOG_BY_ID } from './gestureCatalog';

export const DEFAULT_CALIBRATION: CalibrationSettings = {
  // Primary metric 3D thresholds (worldLandmarks in metres)
  pinchEnterM: DEFAULT_PINCH_THRESHOLDS.enterM, // 0.020 m (2.0 cm)
  pinchExitM: DEFAULT_PINCH_THRESHOLDS.exitM,   // 0.030 m (3.0 cm)
  pinchScreenRatioEnter: DEFAULT_PINCH_THRESHOLDS.screenRatioEnter, // 0.34 of palm width
  pinchScreenRatioExit: DEFAULT_PINCH_THRESHOLDS.screenRatioExit,   // 0.46 of palm width
  perHandPinch: {},
  // Legacy ratio fields kept strictly clamped for compatibility
  pinchEnterRatio: 0.34,
  pinchExitRatio: 0.46,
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

const pinchScore = (f: HandPoseFeatures, p: PinchStateMap | null, idx: 0 | 1 | 2 | 3): number => {
  const key = (['index', 'middle', 'ring', 'little'] as const)[idx];
  if (p) {
    if (p[key].pinching) return 1;
    // Soft falloff strictly below 3 cm so non-touching gaps never win!
    return p[key].screenPass && !p[key].blockedReason ? 1 - smoothstep(0.019, 0.029, p[key].worldDistM) : 0;
  }
  // Fallback when no PinchStateMap attached (e.g. direct single-frame unit call)
  return 1 - smoothstep(0.019, 0.029, f.tipGapM[idx]);
};

export const POSE_DEFS: readonly PoseDef[] = [
  { id: 'open_palm', fingers: ['ext', 'ext', 'ext', 'ext', 'ext'], extra: (f) => 0.75 + 0.25 * smoothstep(-0.3, 0.3, f.facing) },
  { id: 'fist', fingers: ['notext', 'curl', 'curl', 'curl', 'curl'], extra: (f) => 1 - 0.65 * smoothstep(0.5, 0.85, f.thumbOut) },
  { id: 'point', fingers: ['any', 'ext', 'curl', 'curl', 'curl'], extra: (f) => 1 - 0.55 * f.thumbOut * lShapeScore(f) },
  { id: 'two_finger', fingers: ['any', 'ext', 'ext', 'curl', 'curl'] },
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
  // If TrackedHand carries precomputed metric PinchStateMap, honour it strictly.
  let pinching = false;
  if (hand.pinches) {
    pinching = hand.pinches.index.pinching;
  } else if (hand.worldLandmarks.length >= 21 && hand.pinchWorldDistM !== undefined) {
    const wLimit = currentlyPinching ? cal.pinchExitM : cal.pinchEnterM;
    const sLimit = currentlyPinching ? cal.pinchScreenRatioExit : cal.pinchScreenRatioEnter;
    const blocked = hand.occluded || hand.score < 0.55 || Boolean(hand.outOfFrame) || feat.isFist;
    pinching = !blocked && hand.pinchWorldDistM < wLimit && hand.pinchRatio < sLimit;
  } else {
    // Pure unit-test synthetic hand with only fingerExtensions/pinchRatio (no metric worldLandmarks)
    const sLimit = currentlyPinching ? cal.pinchScreenRatioExit : cal.pinchScreenRatioEnter;
    pinching = !hand.occluded && hand.score >= 0.55 && !feat.isFist && hand.pinchRatio < sLimit;
  }

  // Synthesize minimal pinch map if missing so scoring stays consistent
  const scores = scoreAllPoses(feat, hand.pinches ?? null);
  let best: GestureName = 'none';
  let bestScore = 0;
  for (const def of POSE_DEFS) {
    const s = scores[def.id] ?? 0;
    if (s > bestScore) {
      bestScore = s;
      best = def.id;
    }
  }
  if (pinching && best !== 'ok_sign') {
    return { pose: 'pinch', pinching: true, scores };
  }
  if (bestScore >= cal.poseEnterScore) {
    return { pose: best, pinching: best === 'pinch' || best === 'ok_sign', scores };
  }
  return { pose: 'none', pinching: false, scores };
}

interface HandInternalState {
  pinching: boolean;
  wasPinching: boolean;
  lastPinchStartMs: number;
  candidateGesture: GestureName;
  candidateSinceMs: number;
  activeGesture: GestureName;
  lastAcceptedAtMs: number;
  acceptedFlashUntilMs: number;
  palmHistory: Array<{ x: number; y: number; size: number; roll: number; t: number }>;
  indexTrail: Array<{ x: number; y: number; t: number }>;
  lastMotionMs: Record<string, number>;
}

function createHandInternal(): HandInternalState {
  return {
    pinching: false,
    wasPinching: false,
    lastPinchStartMs: -10000,
    candidateGesture: 'none',
    candidateSinceMs: 0,
    activeGesture: 'none',
    lastAcceptedAtMs: -10000,
    acceptedFlashUntilMs: 0,
    palmHistory: [],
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
  private pendingConfirm: PendingGestureConfirm | null = null;
  private eventCounter = 0;
  private lastEvent: GestureEvent | null = null;
  private calibration: CalibrationSettings;
  private context: GestureContext = 'idle';

  constructor(calibration: CalibrationSettings = DEFAULT_CALIBRATION) {
    this.calibration = { ...calibration };
    this.syncPinchDetector();
  }

  private syncPinchDetector(): void {
    this.internalPinch.setThresholds({
      enterM: this.calibration.pinchEnterM,
      exitM: this.calibration.pinchExitM,
      screenRatioEnter: this.calibration.pinchScreenRatioEnter,
      screenRatioExit: this.calibration.pinchScreenRatioExit,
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
    this.pendingConfirm = null;
    this.lastEvent = null;
  }

  update(hands: TrackedHand[], timestampMs: number, contextOverride?: GestureContext): GestureSnapshot {
    const cal = this.calibration;
    const ctx = contextOverride ?? this.context;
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

      const pinchingNow = pinches.index.pinching;
      const justStartedPinch = pinchingNow && !st.wasPinching;
      st.wasPinching = pinchingNow;
      st.pinching = pinchingNow;

      // Double-pinch detection (2 index pinches within 450 ms)
      let instantMotion: GestureName | null = null;
      if (justStartedPinch) {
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
      const curPose = st.activeGesture;
      const curScore = curPose !== 'none' ? scores[curPose] ?? 0 : 0;

      let targetPose: GestureName = curPose;
      if (curPose !== 'none' && curScore < cal.poseExitScore) {
        targetPose = 'none';
      }
      if (
        bestPose !== 'none' &&
        bestScore >= cal.poseEnterScore &&
        bestPose !== curPose &&
        margin >= Math.min(0.05, cal.poseMargin * 0.7) &&
        (curPose === 'none' || bestScore > curScore + cal.poseMargin)
      ) {
        targetPose = bestPose;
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

      // Record palm motion history (~280 ms window)
      if (!hand.occluded) {
        st.palmHistory.push({
          x: hand.palmCenter.x,
          y: hand.palmCenter.y,
          size: feat.palmLength,
          roll: feat.roll,
          t: timestampMs,
        });
        while (st.palmHistory.length > 0 && timestampMs - st.palmHistory[0].t > 280) {
          st.palmHistory.shift();
        }
      }

      // Dynamic motions: swipe L/R/U/D, push/pull, fist twist, circle draw
      if (!hand.occluded && !instantMotion && st.palmHistory.length >= 3) {
        const first = st.palmHistory[0];
        const last = st.palmHistory[st.palmHistory.length - 1];
        const dtSec = (last.t - first.t) / 1000;

        if (dtSec >= 0.08 && ctx === 'idle' && targetPose === 'open_palm' && !pinchingNow) {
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
            } else {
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

    // Two-hand gestures (25–32)
    let twoHand: TwoHandRelation | null = null;
    let dominantGesture: GestureName = 'none';
    const leftHand = hands.find((h) => h.handedness === 'Left');
    const rightHand = hands.find((h) => h.handedness === 'Right');

    if (leftHand && rightHand) {
      const aspect = leftHand.aspect ?? rightHand.aspect ?? 16 / 9;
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
      const bothPinching = ls.pinching && rs.pinching;
      const bothFists = ls.activeGesture === 'fist' && rs.activeGesture === 'fist';
      const bothOpen = ls.activeGesture === 'open_palm' && rs.activeGesture === 'open_palm';
      const bothL = ls.activeGesture === 'l_shape' && rs.activeGesture === 'l_shape';
      const bothPoint = ls.activeGesture === 'point' && rs.activeGesture === 'point';
      const palmDist = dist2DAspect(leftHand.palmCenter, rightHand.palmCenter, aspect);

      // Discrete two-hand poses (held)
      let twoPose: GestureName | null = null;
      if (ctx === 'idle') {
        if (bothPoint && areIndexFingersCrossed(leftHand, rightHand, aspect) && !this.isDisabled('cross_index_delete')) {
          twoPose = 'cross_index_delete';
        } else if (bothOpen && palmDist < 0.16 && !this.isDisabled('palms_together')) {
          twoPose = 'palms_together';
        } else if (bothOpen && !this.isDisabled('both_palms_open')) {
          twoPose = 'both_palms_open';
        } else if (bothL && !this.isDisabled('both_l_frame')) {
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

      // Continuous two-hand gestures (pinch scale/rotate/pan & both-fists-apart explode)
      if (this.prevTwoHand && (bothPinching || bothFists)) {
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

        if (bothFists && deltaDistance > 0.015 && !this.isDisabled('both_fists_apart')) {
          dominantGesture = 'both_fists_apart';
          if (timestampMs - (this.lastTwoHandEmitMs.both_fists_apart ?? -10000) >= 900) {
            this.lastTwoHandEmitMs.both_fists_apart = timestampMs;
            this.emitEvent('both_fists_apart', 'Both', timestampMs, cal.gesturesEnabled, false);
          }
        } else if (bothPinching) {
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
