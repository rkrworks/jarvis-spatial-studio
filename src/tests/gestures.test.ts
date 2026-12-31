import { describe, expect, it } from 'vitest';
import { classifyHandPose, DEFAULT_CALIBRATION, GestureEngine } from '../gestures/gestureEngine';
import type { Handedness, Landmark3D, TrackedHand } from '../types/spatial';

function makeHand(
  handedness: Handedness,
  overrides: Partial<TrackedHand> = {},
): TrackedHand {
  const lm: Landmark3D[] = Array.from({ length: 21 }, (_, i) => ({
    x: 0.5 + (i % 5) * 0.01,
    y: 0.5 - Math.floor(i / 5) * 0.04,
    z: 0,
  }));
  return {
    handedness,
    score: 0.96,
    landmarks: lm,
    worldLandmarks: lm,
    palmCenter: { x: 0.5, y: 0.5, z: 0 },
    indexTip: { x: 0.52, y: 0.35, z: 0 },
    thumbTip: { x: 0.45, y: 0.42, z: 0 },
    pinchRatio: 1.0,
    pinchPoint: { x: 0.5, y: 0.4, z: 0 },
    fingerExtensions: [1, 1, 1, 1, 1],
    rollAngle: 0,
    palmScale: 0.14,
    lastSeenMs: 0,
    occluded: false,
    ...overrides,
  };
}

describe('Gesture pose classifier & hysteresis', () => {
  it('classifies open palm, fist, point, two-finger, and three-finger poses', () => {
    expect(classifyHandPose(makeHand('Right', { fingerExtensions: [1, 1, 1, 1, 1] }), false, DEFAULT_CALIBRATION).pose).toBe('open_palm');
    expect(classifyHandPose(makeHand('Right', { fingerExtensions: [0.1, 0.1, 0.1, 0.1, 0.1] }), false, DEFAULT_CALIBRATION).pose).toBe('fist');
    expect(classifyHandPose(makeHand('Right', { fingerExtensions: [0.2, 0.95, 0.1, 0.1, 0.1] }), false, DEFAULT_CALIBRATION).pose).toBe('point');
    expect(classifyHandPose(makeHand('Right', { fingerExtensions: [0.2, 0.95, 0.95, 0.1, 0.1] }), false, DEFAULT_CALIBRATION).pose).toBe('two_finger');
    expect(classifyHandPose(makeHand('Right', { fingerExtensions: [0.2, 0.95, 0.95, 0.95, 0.1] }), false, DEFAULT_CALIBRATION).pose).toBe('three_finger');
  });

  it('applies pinch hysteresis to prevent chatter between enter and exit thresholds', () => {
    const midRatio = (DEFAULT_CALIBRATION.pinchEnterRatio + DEFAULT_CALIBRATION.pinchExitRatio) / 2;
    const entering = classifyHandPose(makeHand('Right', { pinchRatio: midRatio }), false, DEFAULT_CALIBRATION);
    expect(entering.pinching).toBe(false);

    const holding = classifyHandPose(makeHand('Right', { pinchRatio: midRatio }), true, DEFAULT_CALIBRATION);
    expect(holding.pinching).toBe(true);

    const exiting = classifyHandPose(makeHand('Right', { pinchRatio: DEFAULT_CALIBRATION.pinchExitRatio + 0.05 }), true, DEFAULT_CALIBRATION);
    expect(exiting.pinching).toBe(false);
  });
});

describe('GestureEngine FSM', () => {
  it('enforces deliberate dwell for three-finger undo pose', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    const three = makeHand('Right', { fingerExtensions: [0.2, 0.95, 0.95, 0.95, 0.1] });

    const s1 = eng.update([three], 0);
    expect(s1.handStates.Right?.activeGesture).toBe('none');

    const s2 = eng.update([three], 250);
    expect(s2.handStates.Right?.activeGesture).toBe('none');

    const s3 = eng.update([three], 600);
    expect(s3.handStates.Right?.activeGesture).toBe('three_finger');
    expect(s3.lastEvent?.gesture).toBe('three_finger');
    expect(s3.lastEvent?.accepted).toBe(true);
  });

  it('detects swipe_right velocity burst on open palm', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    eng.update([makeHand('Right', { palmCenter: { x: 0.25, y: 0.5, z: 0 } })], 0);
    eng.update([makeHand('Right', { palmCenter: { x: 0.42, y: 0.5, z: 0 } })], 60);
    const res = eng.update([makeHand('Right', { palmCenter: { x: 0.65, y: 0.5, z: 0 } })], 120);
    expect(res.lastEvent?.gesture).toBe('swipe_right');
  });

  it('tracks two-hand spread/close scale deltas when both hands are pinched', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    const l1 = makeHand('Left', { pinchRatio: 0.2, pinchPoint: { x: 0.4, y: 0.5, z: 0 } });
    const r1 = makeHand('Right', { pinchRatio: 0.2, pinchPoint: { x: 0.6, y: 0.5, z: 0 } });
    eng.update([l1, r1], 0);

    const l2 = makeHand('Left', { pinchRatio: 0.2, pinchPoint: { x: 0.3, y: 0.5, z: 0 } });
    const r2 = makeHand('Right', { pinchRatio: 0.2, pinchPoint: { x: 0.7, y: 0.5, z: 0 } });
    const snap = eng.update([l2, r2], 50);

    expect(snap.twoHand?.active).toBe(true);
    expect(snap.twoHand?.deltaDistance).toBeGreaterThan(0.15);
    expect(snap.dominantGesture).toBe('two_hand_scale');
  });
});
