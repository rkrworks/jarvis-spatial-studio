import { describe, expect, it } from 'vitest';
import {
  calibratePinchThresholds,
  PinchDetector,
} from '../tracking/pinchDetector';
import { deriveTrackedHand } from '../tracking/handTracker';
import {
  buildMetricHand,
  runGestureConfusionMatrix,
  runPinchAcceptanceSuite,
} from '../gestures/syntheticClips';
import { DEFAULT_CALIBRATION, GESTURE_CATALOG, GestureEngine } from '../gestures/gestureEngine';

describe('Part 1: Strict metric pinch detection acceptance tests', () => {
  it('passes 6cm=0, 3cm=0, touching >=95% within 200ms, and all safety guards', () => {
    const report = runPinchAcceptanceSuite();
    console.log('PINCH_ACCEPTANCE_REPORT:', JSON.stringify(report, null, 2));

    expect(report.gap6cmPinches).toBe(0);
    expect(report.gap3cmPinches).toBe(0);
    expect(report.touchingDetectionRatePct).toBeGreaterThanOrEqual(95);
    expect(report.touchingP95LatencyMs).toBeLessThanOrEqual(200);
    expect(report.guardRejectedOccluded).toBe(true);
    expect(report.guardRejectedLowConf).toBe(true);
    expect(report.guardRejectedOutOfFrame).toBe(true);
    expect(report.guardRejectedFist).toBe(true);
    expect(report.passAll).toBe(true);
  });

  it('requires 3 consecutive passing frames to enter and 2 failing frames to release', () => {
    const det = new PinchDetector();
    const touch = buildMetricHand({ curl: [0.25, 0.45, 0.75, 0.8, 0.85], pinchGapM: 0.011 }, 'Right');
    const open = buildMetricHand({ curl: [0.25, 0.45, 0.75, 0.8, 0.85], pinchGapM: 0.045 }, 'Right');

    const r1 = det.update({ handedness: 'Right', score: 0.95, ...touch, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: 0 });
    expect(r1.index.pinching).toBe(false);
    expect(r1.index.enterStreak).toBe(1);

    const r2 = det.update({ handedness: 'Right', score: 0.95, ...touch, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: 33 });
    expect(r2.index.pinching).toBe(false);
    expect(r2.index.enterStreak).toBe(2);

    const r3 = det.update({ handedness: 'Right', score: 0.95, ...touch, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: 66 });
    expect(r3.index.pinching).toBe(true);

    // 1 failing frame holds pinch
    const o1 = det.update({ handedness: 'Right', score: 0.95, ...open, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: 99 });
    expect(o1.index.pinching).toBe(true);
    expect(o1.index.exitStreak).toBe(1);

    // 2nd failing frame releases pinch
    const o2 = det.update({ handedness: 'Right', score: 0.95, ...open, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: 132 });
    expect(o2.index.pinching).toBe(false);
  });

  it('applies identical dual-check rules to middle, ring, and little-finger pinches', () => {
    for (const finger of ['middle', 'ring', 'little'] as const) {
      const det = new PinchDetector();
      const closeHand = buildMetricHand(
        { curl: [0.25, 0.1, 0.1, 0.1, 0.1], pinchGapM: 0.011, pinchFinger: finger },
        'Left',
      );
      const farHand = buildMetricHand(
        { curl: [0.25, 0.1, 0.1, 0.1, 0.1], pinchGapM: 0.045, pinchFinger: finger },
        'Left',
      );

      let outClose;
      for (let i = 0; i < 4; i++) {
        outClose = det.update({ handedness: 'Left', score: 0.95, ...closeHand, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: i * 33 });
      }
      expect(outClose![finger].pinching).toBe(true);

      let outFar;
      for (let i = 4; i < 7; i++) {
        outFar = det.update({ handedness: 'Left', score: 0.95, ...farHand, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: i * 33 });
      }
      expect(outFar![finger].pinching).toBe(false);
    }
  });

  it('calibrates cleanly when separated and flags overlap when touching vs 1cm collide', () => {
    const good = calibratePinchThresholds(
      [0.010, 0.011, 0.011, 0.012, 0.011, 0.010, 0.012],
      [0.019, 0.020, 0.021, 0.022, 0.020, 0.021, 0.022],
    );
    expect(good.ok).toBe(true);
    expect(good.overlap).toBe(false);
    expect(good.enterM).toBeGreaterThan(0.012);
    expect(good.enterM).toBeLessThan(0.020);
    expect(good.exitM).toBeGreaterThan(good.enterM);

    const bad = calibratePinchThresholds(
      [0.015, 0.018, 0.021, 0.020, 0.019, 0.022],
      [0.018, 0.019, 0.020, 0.021, 0.019, 0.022],
    );
    expect(bad.ok).toBe(false);
    expect(bad.overlap).toBe(true);
    expect(bad.message).toMatch(/overlap/i);
  });

  it('rejects a 6cm Z-depth gap straight toward the camera even though 2D projection looks touching', () => {
    const det = new PinchDetector();
    const zGap = buildMetricHand(
      { curl: [0.25, 0.45, 0.75, 0.8, 0.85], pinchGapM: 0.060, zAxisGap: true },
      'Right',
    );
    let out;
    for (let i = 0; i < 6; i++) {
      out = det.update({ handedness: 'Right', score: 0.96, ...zGap, aspect: 16 / 9, occluded: false, isFist: false, timestampMs: i * 33 });
    }
    // 2D ratio looks near 0 (screenPass === true), but true 3D metric distance fails!
    expect(out!.index.screenPass).toBe(true);
    expect(out!.index.worldPass).toBe(false);
    expect(out!.index.pinching).toBe(false);
  });
});

describe('Part 2: 32-gesture catalog, confusion matrix, context gating & confirmation', () => {
  it('registers all 32 gestures in groups of 5 for the tutorial', () => {
    expect(GESTURE_CATALOG.length).toBe(32);
    expect(GESTURE_CATALOG.filter((g) => g.category === 'one_hand').length).toBe(24);
    expect(GESTURE_CATALOG.filter((g) => g.category === 'two_hand').length).toBe(8);
  });

  it('evaluates pose confusion matrix across angles and both hands', () => {
    const cm = runGestureConfusionMatrix();
    console.log('CONFUSION_SUMMARY:', JSON.stringify({ accuracyPct: cm.accuracyPct, confusedPairs: cm.confusedPairs.slice(0, 10) }, null, 2));
    expect(cm.accuracyPct).toBeGreaterThanOrEqual(85);
  });

  it('blocks non-drag gestures during dragging context and requires thumbs_up for crossed-index delete', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    // Test context gate
    const point = buildMetricHand({ curl: [0.95, 0, 1, 1, 1] }, 'Right');
    const thPoint = deriveTrackedHand('Right', 0.96, point.landmarks, point.worldLandmarks, 0, false, 16 / 9);
    const blockedSnap = eng.update([thPoint], 200, 'dragging');
    expect(blockedSnap.handStates.Right?.activeGesture).toBe('none');

    // Test destructive crossed index fingers -> pendingConfirm -> thumbs_up confirms!
    // Put Left palm left-of-centre (cx=0.40) and Right palm right-of-centre (cx=0.60) so their angled index fingers cross at x=0.50 like an X.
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

    // Confirm with thumbs up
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
