import { describe, expect, it } from 'vitest';
import { classifyHandPose, DEFAULT_CALIBRATION, GestureEngine } from '../gestures/gestureEngine';
import { deriveTrackedHand } from '../tracking/handTracker';
import { buildMetricHand } from '../gestures/syntheticClips';
import type { Handedness } from '../types/spatial';

function makeMetricTrackedHand(
  handedness: Handedness,
  curl: [number, number, number, number, number],
  opts: { pinchGapM?: number; cx?: number; cy?: number; t?: number } = {},
) {
  const { landmarks, worldLandmarks } = buildMetricHand(
    { curl, pinchGapM: opts.pinchGapM },
    handedness,
    { cx: opts.cx ?? 0.5, cy: opts.cy ?? 0.55 },
  );
  return deriveTrackedHand(handedness, 0.96, landmarks, worldLandmarks, opts.t ?? 0, false, 16 / 9);
}

describe('Gesture pose classifier & hysteresis', () => {
  it('classifies open palm, point, two-finger, and three-finger poses (Priority 1 pinch may match curled fist)', () => {
    expect(classifyHandPose(makeMetricTrackedHand('Right', [0, 0, 0, 0, 0]), false, DEFAULT_CALIBRATION).pose).toBe('open_palm');
    expect(classifyHandPose(makeMetricTrackedHand('Right', [0.95, 0, 1, 1, 1]), false, DEFAULT_CALIBRATION).pose).toBe('point');
    expect(classifyHandPose(makeMetricTrackedHand('Right', [0.95, 0, 0, 1, 1]), false, DEFAULT_CALIBRATION).pose).toBe('two_finger');
    expect(classifyHandPose(makeMetricTrackedHand('Right', [0.95, 0, 0, 0, 1]), false, DEFAULT_CALIBRATION).pose).toBe('three_finger');
  });

  it('applies ratio pinch hysteresis between 0.42 enter and 0.58 exit', () => {
    const midHand = makeMetricTrackedHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.050 });
    expect(midHand.pinchRatio).toBeGreaterThan(DEFAULT_CALIBRATION.pinchEnterRatio);
    expect(midHand.pinchRatio).toBeLessThan(DEFAULT_CALIBRATION.pinchExitRatio);
    expect(classifyHandPose(midHand, false, DEFAULT_CALIBRATION).pinching).toBe(false);
    expect(classifyHandPose(midHand, true, DEFAULT_CALIBRATION).pinching).toBe(true);

    const exitHand = makeMetricTrackedHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.068 });
    expect(classifyHandPose(exitHand, true, DEFAULT_CALIBRATION).pinching).toBe(false);
  });
});

describe('GestureEngine FSM', () => {
  it('enforces deliberate hold time for three-finger pose', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    const three = makeMetricTrackedHand('Right', [0.95, 0, 0, 0, 1]);

    const s1 = eng.update([three], 0);
    expect(s1.handStates.Right?.activeGesture).toBe('none');

    const s2 = eng.update([three], 60);
    expect(s2.handStates.Right?.activeGesture).toBe('none');

    const s3 = eng.update([three], 180);
    expect(s3.handStates.Right?.activeGesture).toBe('three_finger');
    expect(s3.lastEvent?.gesture).toBe('three_finger');
    expect(s3.lastEvent?.accepted).toBe(true);
  });

  it('detects swipe_right velocity burst on open palm', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    eng.update([makeMetricTrackedHand('Right', [0, 0, 0, 0, 0], { cx: 0.25, t: 0 })], 0);
    eng.update([makeMetricTrackedHand('Right', [0, 0, 0, 0, 0], { cx: 0.42, t: 60 })], 60);
    const res = eng.update([makeMetricTrackedHand('Right', [0, 0, 0, 0, 0], { cx: 0.65, t: 120 })], 120);
    expect(res.lastEvent?.gesture).toBe('swipe_right');
  });

  it('tracks two-hand spread/close scale deltas when both hands are pinched (3-frame debounce)', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    for (let i = 0; i < 4; i++) {
      const l = makeMetricTrackedHand('Left', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.011, cx: 0.4, t: i * 33 });
      const r = makeMetricTrackedHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.011, cx: 0.6, t: i * 33 });
      snap = eng.update([l, r], i * 33);
    }
    const l2 = makeMetricTrackedHand('Left', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.011, cx: 0.3, t: 165 });
    const r2 = makeMetricTrackedHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { pinchGapM: 0.011, cx: 0.7, t: 165 });
    snap = eng.update([l2, r2], 165);

    expect(snap.twoHand?.active).toBe(true);
    expect(snap.twoHand?.deltaDistance).toBeGreaterThan(0.15);
    expect(snap.dominantGesture).toBe('two_hand_scale');
  });
});
