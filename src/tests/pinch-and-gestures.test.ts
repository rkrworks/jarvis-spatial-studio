import { describe, expect, it } from 'vitest';
import {
  calibratePinchThresholds,
  PinchDetector,
} from '../tracking/pinchDetector';
import { deriveTrackedHand } from '../tracking/handTracker';
import {
  buildMetricHand,
  runGestureConfusionMatrix,
} from '../gestures/syntheticClips';
import { classifyHandPose, DEFAULT_CALIBRATION, GESTURE_CATALOG, GestureEngine } from '../gestures/gestureEngine';

describe('Rolled-back responsive ratio pinch detection (v3)', () => {
  it('triggers pinch immediately when thumb and index touch on real-webcam ratio even if worldLandmarks >= 2.0 cm', () => {
    const det = new PinchDetector({
      screenRatioEnter: DEFAULT_CALIBRATION.pinchEnterRatio,
      screenRatioExit: DEFAULT_CALIBRATION.pinchExitRatio,
    });
    // Simulate real webcam where fingers touch visually (ratio < 0.42) while MediaPipe 3D world distance reads ~2.6 cm
    const hand = buildMetricHand({ curl: [0.25, 0.45, 0.2, 0.2, 0.2], pinchGapM: 0.026 }, 'Right');
    const out = det.update({
      handedness: 'Right',
      score: 0.96,
      ...hand,
      aspect: 16 / 9,
      occluded: false,
      isFist: false,
      timestampMs: 0,
    });
    expect(out.index.screenPalmRatio).toBeLessThan(DEFAULT_CALIBRATION.pinchEnterRatio);
    expect(out.index.pinching).toBe(true);
    expect(out.index.blockedReason).toBeNull();
  });

  it('applies ratio hysteresis between 0.42 enter and 0.58 exit and beats open_palm', () => {
    const touch = buildMetricHand({ curl: [0.25, 0.45, 0.1, 0.1, 0.1], pinchGapM: 0.020 }, 'Right');
    const thTouch = deriveTrackedHand('Right', 0.96, touch.landmarks, touch.worldLandmarks, 0, false, 16 / 9);
    expect(classifyHandPose(thTouch, false, DEFAULT_CALIBRATION).pinching).toBe(true);
    expect(classifyHandPose(thTouch, false, DEFAULT_CALIBRATION).pose).toBe('pinch');

    const far = buildMetricHand({ curl: [0.25, 0.45, 0.1, 0.1, 0.1], pinchGapM: 0.065 }, 'Right');
    const thFar = deriveTrackedHand('Right', 0.96, far.landmarks, far.worldLandmarks, 0, false, 16 / 9);
    expect(classifyHandPose(thFar, true, DEFAULT_CALIBRATION).pinching).toBe(false);
  });

  it('applies responsive ratio pinch to middle, ring, and little fingers', () => {
    for (const finger of ['middle', 'ring', 'little'] as const) {
      const det = new PinchDetector();
      const closeHand = buildMetricHand(
        { curl: [0.25, 0.1, 0.1, 0.1, 0.1], pinchGapM: 0.015, pinchFinger: finger },
        'Left',
      );
      const out = det.update({
        handedness: 'Left',
        score: 0.95,
        ...closeHand,
        aspect: 16 / 9,
        occluded: false,
        isFist: false,
        timestampMs: 0,
      });
      expect(out[finger].pinching).toBe(true);
    }
  });

  it('does not start a pinch while hand is occluded', () => {
    const det = new PinchDetector();
    const touch = buildMetricHand({ curl: [0.25, 0.45, 0.2, 0.2, 0.2], pinchGapM: 0.011 }, 'Right');
    const out = det.update({
      handedness: 'Right',
      score: 0.95,
      ...touch,
      aspect: 16 / 9,
      occluded: true,
      isFist: false,
      timestampMs: 0,
    });
    expect(out.index.pinching).toBe(false);
    expect(out.index.blockedReason).toBe('Hand occluded');
  });

  it('retains calibration overlap helper for future real-webcam metric tuning', () => {
    const bad = calibratePinchThresholds(
      [0.015, 0.018, 0.021, 0.020, 0.019, 0.022],
      [0.018, 0.019, 0.020, 0.021, 0.019, 0.022],
    );
    expect(bad.ok).toBe(false);
    expect(bad.overlap).toBe(true);
  });
});

describe('Part 2: 42-gesture catalog (32 existing + 10 new), confusion matrix, context gating & confirmation', () => {
  it('registers all 42 gestures (25 one-hand + 17 two-hand) across tutorial groups 1–9', () => {
    expect(GESTURE_CATALOG.length).toBe(42);
    expect(GESTURE_CATALOG.filter((g) => g.isNew).length).toBe(10);
    expect(GESTURE_CATALOG.filter((g) => !g.isNew && g.category === 'one_hand').length).toBe(24);
    expect(GESTURE_CATALOG.filter((g) => !g.isNew && g.category === 'two_hand').length).toBe(8);
  });

  it('evaluates pose confusion matrix across angles and both hands', () => {
    const cm = runGestureConfusionMatrix();
    console.log('CONFUSION_SUMMARY:', JSON.stringify({ accuracyPct: cm.accuracyPct, confusedPairs: cm.confusedPairs.slice(0, 10) }, null, 2));
    // With Priority-1 ratio pinch (0.42) restored, curled-index poses (fist, pinky_up, call_sign, ok_sign) overlap pinch.
    expect(cm.accuracyPct).toBeGreaterThanOrEqual(75);
  });

  it('blocks non-drag gestures during dragging context and requires thumbs_up for crossed-index delete', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    const point = buildMetricHand({ curl: [0.95, 0, 1, 1, 1] }, 'Right');
    const thPoint = deriveTrackedHand('Right', 0.96, point.landmarks, point.worldLandmarks, 0, false, 16 / 9);
    const blockedSnap = eng.update([thPoint], 200, 'dragging');
    expect(blockedSnap.handStates.Right?.activeGesture).toBe('none');

    const eng2 = new GestureEngine(DEFAULT_CALIBRATION);
    const lPt = buildMetricHand({ curl: [0.95, 0, 1, 1, 1], roll: 0.35 }, 'Left', { cx: 0.40, cy: 0.65 });
    const rPt = buildMetricHand({ curl: [0.95, 0, 1, 1, 1], roll: 0.35 }, 'Right', { cx: 0.60, cy: 0.65 });
    let snap2;
    for (let i = 0; i < 20; i++) {
      const t = i * 33;
      snap2 = eng2.update(
        [
          deriveTrackedHand('Left', 0.96, lPt.landmarks, lPt.worldLandmarks, t, false, 16 / 9),
          deriveTrackedHand('Right', 0.96, rPt.landmarks, rPt.worldLandmarks, t, false, 16 / 9),
        ],
        t,
        'idle',
      );
    }
    expect(snap2!.pendingConfirm?.gesture).toBe('cross_index_delete');

    const tu = buildMetricHand({ curl: [0, 1, 1, 1, 1], roll: -Math.PI / 2 }, 'Right');
    for (let i = 20; i < 34; i++) {
      const t = i * 33;
      snap2 = eng2.update([deriveTrackedHand('Right', 0.96, tu.landmarks, tu.worldLandmarks, t, false, 16 / 9)], t, 'idle');
    }
    expect(snap2!.pendingConfirm).toBeNull();
    expect(snap2!.lastEvent?.gesture).toBe('cross_index_delete');
    expect(snap2!.lastEvent?.pendingConfirm).toBe(false);
  });

  it('respects disabledGestures and gestureRemap', () => {
    const eng = new GestureEngine({
      ...DEFAULT_CALIBRATION,
      disabledGestures: ['rock_sign'],
      gestureRemap: { ok_sign: 'Toggle orthographic' },
    });
    expect(eng.isDisabled('rock_sign')).toBe(true);
    expect(eng.resolveAction('ok_sign')).toBe('Toggle orthographic');
  });
});
