import type {
  CalibrationSettings,
  GestureEvent,
  GestureName,
  GestureSnapshot,
  Handedness,
  HandGestureState,
  TrackedHand,
  TwoHandRelation,
  Vec3,
} from '../types/spatial';

export const DEFAULT_CALIBRATION: CalibrationSettings = {
  pinchEnterRatio: 0.42,
  pinchExitRatio: 0.58,
  curlThreshold: 0.42,
  extendThreshold: 0.62,
  smoothingMinCutoff: 1.5,
  smoothingBeta: 0.09,
  dwellMs: 140,
  cooldownMs: 380,
  swipeVelocityThreshold: 1.35, // normalized screen widths per second
  dominantHand: 'Right',
  cursorSensitivity: 1.2,
  gesturesEnabled: true,
  threeFingerDwellMs: 520,
};

export const GESTURE_LABELS: Record<GestureName, string> = {
  none: 'Idle',
  pinch: 'Pinch',
  open_palm: 'Open palm',
  fist: 'Closed fist',
  point: 'Index point',
  two_finger: 'Two fingers',
  three_finger: 'Three fingers',
  swipe_left: 'Swipe left',
  swipe_right: 'Swipe right',
  swipe_up: 'Swipe up',
  swipe_down: 'Swipe down',
  two_hand_scale: 'Two-hand scale',
  two_hand_transform: 'Two-hand transform',
};

interface HandInternalState {
  pinching: boolean;
  candidateGesture: GestureName;
  candidateSinceMs: number;
  activeGesture: GestureName;
  lastAcceptedAtMs: number;
  acceptedFlashUntilMs: number;
  palmHistory: Array<{ x: number; y: number; t: number }>;
  lastSwipeMs: number;
}

function createHandInternal(): HandInternalState {
  return {
    pinching: false,
    candidateGesture: 'none',
    candidateSinceMs: 0,
    activeGesture: 'none',
    lastAcceptedAtMs: -10000,
    acceptedFlashUntilMs: 0,
    palmHistory: [],
    lastSwipeMs: -10000,
  };
}

/** Pure single-hand pose classification with pinch hysteresis. */
export function classifyHandPose(
  hand: TrackedHand,
  currentlyPinching: boolean,
  cal: CalibrationSettings,
): { pose: GestureName; pinching: boolean } {
  const pinchThreshold = currentlyPinching ? cal.pinchExitRatio : cal.pinchEnterRatio;
  const pinching = hand.pinchRatio < pinchThreshold;

  const [, idx, mid, ring, pinky] = hand.fingerExtensions;
  const ext = (v: number) => v >= cal.extendThreshold;
  const curl = (v: number) => v <= cal.curlThreshold;

  // Priority 1: Pinch (thumb + index close)
  if (pinching) {
    return { pose: 'pinch', pinching: true };
  }

  // Priority 2: Three-finger pose (index + middle + ring extended, pinky curled)
  if (ext(idx) && ext(mid) && ext(ring) && curl(pinky)) {
    return { pose: 'three_finger', pinching: false };
  }

  // Priority 3: Two-finger pose (index + middle extended, ring + pinky curled)
  if (ext(idx) && ext(mid) && curl(ring) && curl(pinky)) {
    return { pose: 'two_finger', pinching: false };
  }

  // Priority 4: Index pointing (index extended, middle + ring + pinky curled)
  if (ext(idx) && curl(mid) && curl(ring) && curl(pinky)) {
    return { pose: 'point', pinching: false };
  }

  // Priority 5: Closed fist (all 4 fingers curled)
  if (curl(idx) && curl(mid) && curl(ring) && curl(pinky)) {
    return { pose: 'fist', pinching: false };
  }

  // Priority 6: Open palm (at least 4 fingers extended including index, middle, ring)
  const extendedCount = hand.fingerExtensions.filter((v) => ext(v)).length;
  if (extendedCount >= 4 && ext(idx) && ext(mid) && ext(ring)) {
    return { pose: 'open_palm', pinching: false };
  }

  return { pose: 'none', pinching: false };
}

export class GestureEngine {
  private states: Record<Handedness, HandInternalState> = {
    Left: createHandInternal(),
    Right: createHandInternal(),
  };
  private prevTwoHand: {
    distance: number;
    midpoint: Vec3;
    angleRad: number;
  } | null = null;
  private eventCounter = 0;
  private lastEvent: GestureEvent | null = null;
  private calibration: CalibrationSettings;

  constructor(calibration: CalibrationSettings = DEFAULT_CALIBRATION) {
    this.calibration = { ...calibration };
  }

  setCalibration(calibration: CalibrationSettings): void {
    this.calibration = { ...calibration };
  }

  getCalibration(): CalibrationSettings {
    return { ...this.calibration };
  }

  reset(): void {
    this.states.Left = createHandInternal();
    this.states.Right = createHandInternal();
    this.prevTwoHand = null;
    this.lastEvent = null;
  }

  update(hands: TrackedHand[], timestampMs: number): GestureSnapshot {
    const cal = this.calibration;
    const handStates: Partial<Record<Handedness, HandGestureState>> = {};
    const seen = new Set<Handedness>();

    for (const hand of hands) {
      seen.add(hand.handedness);
      const st = this.states[hand.handedness];
      const { pose, pinching } = classifyHandPose(hand, st.pinching, cal);
      st.pinching = pinching;

      // Record palm velocity window for swipe detection (~220ms lookback)
      if (!hand.occluded) {
        st.palmHistory.push({ x: hand.palmCenter.x, y: hand.palmCenter.y, t: timestampMs });
        while (st.palmHistory.length > 0 && timestampMs - st.palmHistory[0].t > 240) {
          st.palmHistory.shift();
        }
      }

      // Check swipe (only when hand is open/moving fast and not pinching, off cooldown)
      let swipeDetected: GestureName | null = null;
      if (
        !pinching &&
        !hand.occluded &&
        pose === 'open_palm' &&
        st.palmHistory.length >= 3 &&
        timestampMs - st.lastSwipeMs > cal.cooldownMs * 1.6
      ) {
        const first = st.palmHistory[0];
        const last = st.palmHistory[st.palmHistory.length - 1];
        const dtSec = (last.t - first.t) / 1000;
        if (dtSec >= 0.08) {
          const vx = (last.x - first.x) / dtSec;
          const vy = (last.y - first.y) / dtSec;
          const speed = Math.hypot(vx, vy);
          if (speed >= cal.swipeVelocityThreshold) {
            if (Math.abs(vx) >= Math.abs(vy) * 1.35) {
              swipeDetected = vx > 0 ? 'swipe_right' : 'swipe_left';
            } else if (Math.abs(vy) >= Math.abs(vx) * 1.35) {
              swipeDetected = vy > 0 ? 'swipe_down' : 'swipe_up';
            }
            if (swipeDetected) {
              st.lastSwipeMs = timestampMs;
              st.palmHistory = [];
              st.acceptedFlashUntilMs = timestampMs + 420;
              this.emitEvent(swipeDetected, hand.handedness, timestampMs, cal.gesturesEnabled);
            }
          }
        }
      }

      // Dwell + hysteresis + cooldown state machine for static poses
      const requiredDwell =
        pose === 'three_finger'
          ? cal.threeFingerDwellMs
          : pose === 'pinch'
            ? Math.min(80, cal.dwellMs)
            : cal.dwellMs;

      if (pose !== st.candidateGesture) {
        st.candidateGesture = pose;
        st.candidateSinceMs = timestampMs;
      }

      const elapsed = Math.max(0, timestampMs - st.candidateSinceMs);
      const dwellProgress = pose === 'none' ? 0 : Math.min(1, elapsed / Math.max(16, requiredDwell));

      if (pose !== st.activeGesture) {
        const canAccept =
          pose === 'none' ||
          (elapsed >= requiredDwell && timestampMs - st.lastAcceptedAtMs >= (pose === 'pinch' ? 120 : cal.cooldownMs));

        if (canAccept) {
          st.activeGesture = pose;
          if (pose !== 'none' && !swipeDetected) {
            st.lastAcceptedAtMs = timestampMs;
            st.acceptedFlashUntilMs = timestampMs + 340;
            this.emitEvent(pose, hand.handedness, timestampMs, cal.gesturesEnabled);
          }
        }
      }

      handStates[hand.handedness] = {
        handedness: hand.handedness,
        rawGesture: swipeDetected ?? pose,
        activeGesture: swipeDetected ?? st.activeGesture,
        dwellProgress,
        pinching: st.pinching,
        acceptedFlashMs: Math.max(0, st.acceptedFlashUntilMs - timestampMs),
      };
    }

    // Clear hands that disappeared
    for (const side of ['Left', 'Right'] as const) {
      if (!seen.has(side)) {
        this.states[side] = createHandInternal();
      }
    }

    // Two-hand relation (scale / translate / rotate) when both hands are present
    let twoHand: TwoHandRelation | null = null;
    const leftHand = hands.find((h) => h.handedness === 'Left');
    const rightHand = hands.find((h) => h.handedness === 'Right');
    let dominantGesture: GestureName = 'none';

    if (leftHand && rightHand) {
      const lx = leftHand.pinchPoint.x;
      const ly = leftHand.pinchPoint.y;
      const lz = leftHand.pinchPoint.z;
      const rx = rightHand.pinchPoint.x;
      const ry = rightHand.pinchPoint.y;
      const rz = rightHand.pinchPoint.z;
      const distance = Math.hypot(rx - lx, ry - ly, (rz - lz) * 0.4);
      const midpoint: Vec3 = [(lx + rx) * 0.5, (ly + ry) * 0.5, (lz + rz) * 0.5];
      const angleRad = Math.atan2(ry - ly, rx - lx);

      const bothEngaged =
        (this.states.Left.pinching && this.states.Right.pinching) ||
        (this.states.Left.activeGesture === 'fist' && this.states.Right.activeGesture === 'fist');

      if (this.prevTwoHand && bothEngaged) {
        const deltaDistance = distance - this.prevTwoHand.distance;
        const deltaMidpoint: Vec3 = [
          midpoint[0] - this.prevTwoHand.midpoint[0],
          midpoint[1] - this.prevTwoHand.midpoint[1],
          midpoint[2] - this.prevTwoHand.midpoint[2],
        ];
        let deltaAngleRad = angleRad - this.prevTwoHand.angleRad;
        if (deltaAngleRad > Math.PI) deltaAngleRad -= Math.PI * 2;
        if (deltaAngleRad < -Math.PI) deltaAngleRad += Math.PI * 2;

        twoHand = {
          distance,
          midpoint,
          angleRad,
          deltaDistance,
          deltaMidpoint,
          deltaAngleRad,
          active: true,
        };
        dominantGesture = Math.abs(deltaDistance) > 0.008 ? 'two_hand_scale' : 'two_hand_transform';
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
    }

    if (dominantGesture === 'none') {
      const domState = handStates[cal.dominantHand] ?? handStates.Right ?? handStates.Left;
      dominantGesture = domState?.activeGesture ?? 'none';
    }

    return {
      hands,
      handStates,
      dominantGesture,
      twoHand,
      lastEvent: this.lastEvent,
    };
  }

  private emitEvent(gesture: GestureName, hand: Handedness | 'Both', timestampMs: number, accepted: boolean): void {
    this.lastEvent = {
      id: ++this.eventCounter,
      gesture,
      hand,
      timestampMs,
      accepted,
      reason: accepted ? undefined : 'Gestures paused',
    };
  }
}
