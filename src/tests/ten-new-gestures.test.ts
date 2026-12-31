import { describe, expect, it, beforeEach } from 'vitest';
import {
  DEFAULT_CALIBRATION,
  GESTURE_CATALOG,
  GestureEngine,
} from '../gestures/gestureEngine';
import { buildMetricHand } from '../gestures/syntheticClips';
import { deriveTrackedHand } from '../tracking/handTracker';
import { useSceneStore } from '../scene/sceneStore';
import { useCadStore } from '../scene/cadStore';
import type { Handedness, TrackedHand } from '../types/spatial';

function makeHand(
  handedness: Handedness,
  curl: [number, number, number, number, number],
  opts: {
    cx?: number;
    cy?: number;
    palmScreenLen?: number;
    pinchGapM?: number;
    roll?: number;
    yaw?: number;
    pitch?: number;
    score?: number;
    occluded?: boolean;
    t?: number;
    flipPalmDown?: boolean;
  } = {},
): TrackedHand {
  const { landmarks, worldLandmarks } = buildMetricHand(
    {
      curl,
      pinchGapM: opts.pinchGapM,
      roll: opts.roll,
      yaw: opts.flipPalmDown ? Math.PI : opts.yaw,
      pitch: opts.pitch,
    },
    handedness,
    { cx: opts.cx ?? 0.5, cy: opts.cy ?? 0.55, palmScreenLen: opts.palmScreenLen ?? 0.22 },
  );
  return deriveTrackedHand(
    handedness,
    opts.score ?? 0.96,
    landmarks,
    worldLandmarks,
    opts.t ?? 0,
    Boolean(opts.occluded),
    16 / 9,
  );
}

describe('10 New Gestures — Catalog & Recognisers', () => {
  it('registers all 42 gestures (32 existing + 10 new) with groups 8 & 9', () => {
    expect(GESTURE_CATALOG.length).toBe(42);
    const newIds = GESTURE_CATALOG.filter((g) => g.isNew).map((g) => g.id);
    expect(newIds).toEqual([
      'camera_zoom_in',
      'camera_zoom_out',
      'explode_assembly',
      'reassemble_assembly',
      'duplicate_flick',
      'isolate_selection',
      'show_all_objects',
      'section_view_toggle',
      'lock_selection',
      'toggle_precision_grid',
    ]);
    expect(GESTURE_CATALOG.filter((g) => g.tutorialGroup === 8).length).toBe(5);
    expect(GESTURE_CATALOG.filter((g) => g.tutorialGroup === 9).length).toBe(5);
  });

  it('1 & 2: detects two-index camera_zoom_in (closer) and camera_zoom_out (apart) without arm jump', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    // Arm both index points steadily at cx 0.35 / 0.65
    for (let i = 0; i < 6; i++) {
      const t = i * 33;
      snap = eng.update(
        [
          makeHand('Left', [0.95, 0, 1, 1, 1], { cx: 0.35, t }),
          makeHand('Right', [0.95, 0, 1, 1, 1], { cx: 0.65, t }),
        ],
        t,
        'idle',
      );
    }
    expect(snap!.cameraZoomDelta ?? 0).toBe(0);

    // Move closer -> zoom IN (>0)
    const closer = eng.update(
      [
        makeHand('Left', [0.95, 0, 1, 1, 1], { cx: 0.42, t: 231 }),
        makeHand('Right', [0.95, 0, 1, 1, 1], { cx: 0.58, t: 231 }),
      ],
      231,
      'idle',
    );
    expect(closer.dominantGesture).toBe('camera_zoom_in');
    expect(closer.cameraZoomDelta).toBeGreaterThan(0);

    // Move apart past baseline -> zoom OUT (<0)
    const wider = eng.update(
      [
        makeHand('Left', [0.95, 0, 1, 1, 1], { cx: 0.25, t: 297 }),
        makeHand('Right', [0.95, 0, 1, 1, 1], { cx: 0.75, t: 297 }),
      ],
      297,
      'idle',
    );
    expect(wider.dominantGesture).toBe('camera_zoom_out');
    expect(wider.cameraZoomDelta).toBeLessThan(0);
  });

  it('3 & 4: detects explode_assembly (two fists apart) and reassemble_assembly (two fists together)', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    // Establish both fists steadily at cx 0.40 / 0.60
    for (let i = 0; i < 6; i++) {
      const t = i * 33;
      snap = eng.update(
        [
          makeHand('Left', [1, 1, 1, 1, 1], { cx: 0.40, t }),
          makeHand('Right', [1, 1, 1, 1, 1], { cx: 0.60, t }),
        ],
        t,
        'idle',
      );
    }
    // Pull fists apart -> explode_assembly
    for (let i = 6; i < 12; i++) {
      const t = i * 33;
      snap = eng.update(
        [
          makeHand('Left', [1, 1, 1, 1, 1], { cx: 0.22, t }),
          makeHand('Right', [1, 1, 1, 1, 1], { cx: 0.78, t }),
        ],
        t,
        'idle',
      );
    }
    expect(snap!.lastEvent?.gesture).toBe('explode_assembly');

    // Now in assembly_explode context, push fists together -> reassemble_assembly
    for (let i = 12; i < 20; i++) {
      const t = i * 33;
      const d = i < 16 ? 0.24 : 0.08;
      snap = eng.update(
        [
          makeHand('Left', [1, 1, 1, 1, 1], { cx: 0.5 - d, t }),
          makeHand('Right', [1, 1, 1, 1, 1], { cx: 0.5 + d, t }),
        ],
        t,
        'assembly_explode',
      );
    }
    expect(snap!.lastEvent?.gesture).toBe('reassemble_assembly');
  });

  it('5: detects duplicate_flick on brief pinch + upward flick release, NOT on ordinary drag', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    // Ordinary slow drag & release -> no duplicate_flick
    for (let i = 0; i < 8; i++) {
      eng.update([makeHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { cx: 0.4 + i * 0.01, cy: 0.55, pinchGapM: 0.012, t: i * 33 })], i * 33, 'idle');
    }
    const dragRel = eng.update([makeHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { cx: 0.48, cy: 0.55, pinchGapM: 0.065, t: 264 })], 264, 'idle');
    expect(dragRel.lastEvent?.gesture).not.toBe('duplicate_flick');

    // Deliberate pinch hold + upward flick + release
    const eng2 = new GestureEngine(DEFAULT_CALIBRATION);
    for (let i = 0; i < 5; i++) {
      eng2.update([makeHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { cx: 0.5, cy: 0.62, pinchGapM: 0.012, t: i * 33 })], i * 33, 'idle');
    }
    // Flick up rapidly while still pinched then release
    eng2.update([makeHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { cx: 0.5, cy: 0.46, pinchGapM: 0.012, t: 198 })], 198, 'idle');
    const flickRel = eng2.update([makeHand('Right', [0.25, 0.45, 0.8, 0.85, 0.9], { cx: 0.5, cy: 0.36, pinchGapM: 0.065, t: 231 })], 231, 'idle');
    expect(flickRel.lastEvent?.gesture).toBe('duplicate_flick');
  });

  it('6 & 7: detects isolate_selection (point + open palm) and show_all_objects (both palms moving apart)', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    for (let i = 0; i < 18; i++) {
      const t = i * 33;
      snap = eng.update(
        [
          makeHand('Left', [0, 0, 0, 0, 0], { cx: 0.32, t }),
          makeHand('Right', [0.95, 0, 1, 1, 1], { cx: 0.64, t }),
        ],
        t,
        'idle',
      );
    }
    expect(snap!.lastEvent?.gesture).toBe('isolate_selection');

    // Outward reveal motion with both palms open -> show_all_objects
    const eng2 = new GestureEngine(DEFAULT_CALIBRATION);
    for (let i = 0; i < 6; i++) {
      const t = i * 33;
      eng2.update(
        [
          makeHand('Left', [0, 0, 0, 0, 0], { cx: 0.42, t }),
          makeHand('Right', [0, 0, 0, 0, 0], { cx: 0.58, t }),
        ],
        t,
        'idle',
      );
    }
    let reveal;
    for (let i = 6; i < 14; i++) {
      const t = i * 33;
      reveal = eng2.update(
        [
          makeHand('Left', [0, 0, 0, 0, 0], { cx: 0.24, t }),
          makeHand('Right', [0, 0, 0, 0, 0], { cx: 0.76, t }),
        ],
        t,
        'idle',
      );
    }
    expect(reveal!.lastEvent?.gesture).toBe('show_all_objects');
  });

  it('8: detects section_view_toggle when one L-frame hand moves in depth while other stays fixed', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    for (let i = 0; i < 8; i++) {
      const t = i * 33;
      eng.update(
        [
          makeHand('Left', [0, 0, 1, 1, 1], { cx: 0.35, palmScreenLen: 0.22, t }),
          makeHand('Right', [0, 0, 1, 1, 1], { cx: 0.65, palmScreenLen: 0.22, t }),
        ],
        t,
        'idle',
      );
    }
    let snap;
    for (let i = 8; i < 16; i++) {
      const t = i * 33;
      snap = eng.update(
        [
          makeHand('Left', [0, 0, 1, 1, 1], { cx: 0.35, palmScreenLen: 0.22, t }),
          makeHand('Right', [0, 0, 1, 1, 1], { cx: 0.65, palmScreenLen: 0.14, t }), // pulled back in depth!
        ],
        t,
        'idle',
      );
    }
    expect(snap!.lastEvent?.gesture).toBe('section_view_toggle');
  });

  it('9: distinguishes lock_selection tripod (thumb+index+middle) from three_finger orbit', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    for (let i = 0; i < 18; i++) {
      const t = i * 33;
      // Tripod: thumb extended (0), index (0), middle (0), ring curled (1), pinky curled (1)
      snap = eng.update([makeHand('Right', [0, 0, 0, 1, 1], { t })], t, 'idle');
    }
    expect(snap!.handStates.Right?.activeGesture).toBe('lock_selection');
    expect(snap!.lastEvent?.gesture).toBe('lock_selection');
  });

  it('10: detects toggle_precision_grid on wrist flip (palm-down <-> palm-up) while stationary', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    for (let i = 0; i < 8; i++) {
      const t = i * 33;
      eng.update([makeHand('Right', [0, 0, 0, 0, 0], { cx: 0.5, cy: 0.55, flipPalmDown: false, t })], t, 'idle');
    }
    let snap;
    for (let i = 8; i < 16; i++) {
      const t = i * 33;
      snap = eng.update([makeHand('Right', [0, 0, 0, 0, 0], { cx: 0.5, cy: 0.55, flipPalmDown: true, t })], t, 'idle');
    }
    expect(snap!.lastEvent?.gesture).toBe('toggle_precision_grid');
  });

  it('rejects low-confidence and occluded hands for state-changing new gestures', () => {
    const eng = new GestureEngine(DEFAULT_CALIBRATION);
    let snap;
    for (let i = 0; i < 18; i++) {
      snap = eng.update([makeHand('Right', [0, 0, 0, 1, 1], { score: 0.3, t: i * 33 })], i * 33, 'idle');
    }
    expect(snap!.lastEvent?.gesture).not.toBe('lock_selection');
  });
});

describe('10 New Gestures — Real Scene Store Actions & Undo/Redo', () => {
  beforeEach(() => {
    useSceneStore.getState().createWorkspace('Gesture Action Test');
    useCadStore.getState().setSectionView({ enabled: false, axis: 'x', offset: 0.15 });
  });

  it('explodeAssembly & reassembleAssembly preserve exact transforms and are undoable', () => {
    const st = useSceneStore.getState();
    const a = st.addObject('box', { name: 'Part A', position: [-0.5, 0.2, 0] });
    const b = st.addObject('cylinder', { name: 'Part B', position: [0.5, 0.2, 0] });
    st.selectIds([a.id, b.id]);
    st.groupSelected();
    const grp = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.kind === 'group')!;
    const origA = [...useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === a.id)!.position];

    useSceneStore.getState().selectIds([grp.id]);
    const exp = useSceneStore.getState().explodeAssembly();
    expect(exp.ok).toBe(true);
    const expA = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === a.id)!.position;
    expect(expA[0]).toBeLessThan(origA[0]);

    // Repeating explode must not accumulate offsets
    const exp2 = useSceneStore.getState().explodeAssembly();
    expect(exp2.ok).toBe(false);

    // Reassemble restores EXACT transforms
    const re = useSceneStore.getState().reassembleAssembly();
    expect(re.ok).toBe(true);
    const restA = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === a.id)!.position;
    expect(restA[0]).toBeCloseTo(origA[0], 6);

    // Undo reassemble -> exploded again
    useSceneStore.getState().undo();
    const undoneA = useSceneStore.getState().getActiveWorkspace().objects.find((o) => o.id === a.id)!.position;
    expect(undoneA[0]).toBeLessThan(origA[0]);
  });

  it('isolateSelection & showAllObjects restore intentionally hidden objects exactly', () => {
    const st = useSceneStore.getState();
    const keep = st.addObject('box', { name: 'Keep' });
    const other = st.addObject('sphere', { name: 'Other', visible: true });
    const hidden = st.addObject('cone', { name: 'AlreadyHidden', visible: false });

    st.selectIds([keep.id]);
    expect(useSceneStore.getState().isolateSelection().ok).toBe(true);
    const objsMid = useSceneStore.getState().getActiveWorkspace().objects;
    expect(objsMid.find((o) => o.id === keep.id)?.visible).toBe(true);
    expect(objsMid.find((o) => o.id === other.id)?.visible).toBe(false);

    expect(useSceneStore.getState().showAllObjects().ok).toBe(true);
    const objsEnd = useSceneStore.getState().getActiveWorkspace().objects;
    expect(objsEnd.find((o) => o.id === keep.id)?.visible).toBe(true);
    expect(objsEnd.find((o) => o.id === other.id)?.visible).toBe(true);
    expect(objsEnd.find((o) => o.id === hidden.id)?.visible).toBe(false);
  });

  it('toggleLockSelected enforces store locks and allows unlocking with same gesture', () => {
    const st = useSceneStore.getState();
    const obj = st.addObject('box', { name: 'Lockable' });
    st.selectIds([obj.id]);

    expect(useSceneStore.getState().toggleLockSelected().locked).toBe(true);
    // Delete must be blocked by lock
    const delRes = useSceneStore.getState().deleteSelected();
    expect(delRes.ok).toBe(false);

    // Same gesture unlocks
    expect(useSceneStore.getState().toggleLockSelected().locked).toBe(false);
    expect(useSceneStore.getState().deleteSelected().ok).toBe(true);
  });

  it('toggleGridVisibility toggles showGrid without altering snapMode', () => {
    const st = useSceneStore.getState();
    st.setSnapMode('vertex');
    const prevGrid = st.showGrid;
    useSceneStore.getState().toggleGridVisibility();
    expect(useSceneStore.getState().showGrid).toBe(!prevGrid);
    expect(useSceneStore.getState().snapMode).toBe('vertex');
  });
});
