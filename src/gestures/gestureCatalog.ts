import type { GestureContext, GestureName } from '../types/spatial';

export interface GestureCatalogEntry {
  number: number;
  id: GestureName;
  name: string;
  category: 'one_hand' | 'two_hand';
  defaultAction: string;
  hint: string;
  holdMs: number;
  cooldownMs: number;
  contexts: GestureContext[];
  destructive?: boolean;
  requiresConfirm?: GestureName;
  /** Group of 5 for the guided tutorial (1..7). */
  tutorialGroup: number;
}

export const GESTURE_CATALOG: readonly GestureCatalogEntry[] = [
  // One-hand gestures (1–24)
  { number: 1, id: 'point', name: 'Index point', category: 'one_hand', defaultAction: 'Move cursor, highlight', hint: 'Extend index finger only, curl the rest.', holdMs: 60, cooldownMs: 80, contexts: ['idle', 'sketching'], tutorialGroup: 1 },
  { number: 2, id: 'pinch', name: 'Thumb–index pinch', category: 'one_hand', defaultAction: 'Select; hold to drag', hint: 'Touch thumb tip and index fingertip (< 2 cm).', holdMs: 50, cooldownMs: 120, contexts: ['idle', 'dragging', 'sketching'], tutorialGroup: 1 },
  { number: 3, id: 'double_pinch', name: 'Double pinch', category: 'one_hand', defaultAction: 'Edit the item', hint: 'Two quick thumb–index pinches within 450 ms.', holdMs: 0, cooldownMs: 550, contexts: ['idle'], tutorialGroup: 1 },
  { number: 4, id: 'pinch_middle', name: 'Thumb–middle pinch', category: 'one_hand', defaultAction: 'Context radial menu', hint: 'Touch thumb tip and middle fingertip.', holdMs: 90, cooldownMs: 420, contexts: ['idle'], tutorialGroup: 1 },
  { number: 5, id: 'pinch_ring', name: 'Thumb–ring pinch', category: 'one_hand', defaultAction: 'Undo', hint: 'Touch thumb tip and ring fingertip.', holdMs: 120, cooldownMs: 480, contexts: ['idle', 'sketching'], tutorialGroup: 1 },

  { number: 6, id: 'pinch_little', name: 'Thumb–little pinch', category: 'one_hand', defaultAction: 'Redo', hint: 'Touch thumb tip and little fingertip.', holdMs: 120, cooldownMs: 480, contexts: ['idle', 'sketching'], tutorialGroup: 2 },
  { number: 7, id: 'fist', name: 'Closed fist', category: 'one_hand', defaultAction: 'Grab and move body', hint: 'Curl all four fingers into the palm.', holdMs: 110, cooldownMs: 220, contexts: ['idle', 'dragging'], tutorialGroup: 2 },
  { number: 8, id: 'fist_twist', name: 'Fist and twist', category: 'one_hand', defaultAction: 'Rotate selection', hint: 'Hold a fist and rotate your wrist.', holdMs: 0, cooldownMs: 120, contexts: ['dragging'], tutorialGroup: 2 },
  { number: 9, id: 'open_palm', name: 'Open palm (held)', category: 'one_hand', defaultAction: 'Cancel', hint: 'Open all five fingers steadily.', holdMs: 220, cooldownMs: 420, contexts: ['idle', 'dragging', 'sketching'], tutorialGroup: 2 },
  { number: 10, id: 'thumbs_up', name: 'Thumbs up', category: 'one_hand', defaultAction: 'Confirm', hint: 'Closed fist with thumb pointing up.', holdMs: 200, cooldownMs: 500, contexts: ['idle', 'dragging', 'sketching'], tutorialGroup: 2 },

  { number: 11, id: 'thumbs_down', name: 'Thumbs down', category: 'one_hand', defaultAction: 'Reject preview', hint: 'Closed fist with thumb pointing down.', holdMs: 200, cooldownMs: 500, contexts: ['idle', 'dragging', 'sketching'], tutorialGroup: 3 },
  { number: 12, id: 'two_finger', name: 'Two fingers drag', category: 'one_hand', defaultAction: 'Pan camera', hint: 'Index and middle extended, ring and little curled.', holdMs: 100, cooldownMs: 200, contexts: ['idle', 'sketching'], tutorialGroup: 3 },
  { number: 13, id: 'three_finger', name: 'Three fingers drag', category: 'one_hand', defaultAction: 'Orbit camera', hint: 'Index, middle and ring extended, little curled.', holdMs: 120, cooldownMs: 200, contexts: ['idle'], tutorialGroup: 3 },
  { number: 14, id: 'four_finger', name: 'Four fingers (held)', category: 'one_hand', defaultAction: 'Zoom to fit', hint: 'Four fingers up, thumb tucked in.', holdMs: 380, cooldownMs: 650, contexts: ['idle'], tutorialGroup: 3 },
  { number: 15, id: 'l_shape', name: 'L shape', category: 'one_hand', defaultAction: 'Measure tool', hint: 'Extend thumb and index at ~90°, curl the rest.', holdMs: 220, cooldownMs: 550, contexts: ['idle'], tutorialGroup: 3 },

  { number: 16, id: 'ok_sign', name: 'OK sign', category: 'one_hand', defaultAction: 'Toggle snapping', hint: 'Pinch thumb & index while middle/ring/little stay up.', holdMs: 240, cooldownMs: 650, contexts: ['idle', 'sketching'], tutorialGroup: 4 },
  { number: 17, id: 'pinky_up', name: 'Little finger up', category: 'one_hand', defaultAction: 'Sketch mode', hint: 'Extend only the little finger.', holdMs: 260, cooldownMs: 650, contexts: ['idle'], tutorialGroup: 4 },
  { number: 18, id: 'rock_sign', name: 'Rock sign', category: 'one_hand', defaultAction: 'Toggle wireframe', hint: 'Index and little extended, middle and ring curled.', holdMs: 260, cooldownMs: 650, contexts: ['idle'], tutorialGroup: 4 },
  { number: 19, id: 'call_sign', name: 'Call sign', category: 'one_hand', defaultAction: 'Voice command', hint: 'Thumb and little extended, three middle fingers curled.', holdMs: 260, cooldownMs: 750, contexts: ['idle'], tutorialGroup: 4 },
  { number: 20, id: 'swipe_left', name: 'Swipe left / right', category: 'one_hand', defaultAction: 'Prev / next tool', hint: 'Sweep open palm briskly left or right.', holdMs: 0, cooldownMs: 600, contexts: ['idle'], tutorialGroup: 4 },

  { number: 21, id: 'swipe_up', name: 'Swipe up / down', category: 'one_hand', defaultAction: 'Show / hide panels', hint: 'Sweep open palm briskly up or down.', holdMs: 0, cooldownMs: 650, contexts: ['idle'], tutorialGroup: 5 },
  { number: 22, id: 'circle_draw', name: 'Draw circle with index', category: 'one_hand', defaultAction: 'Circle tool', hint: 'Trace a closed loop with index finger pointing.', holdMs: 0, cooldownMs: 900, contexts: ['idle', 'sketching'], tutorialGroup: 5 },
  { number: 23, id: 'push_in', name: 'Push toward camera', category: 'one_hand', defaultAction: 'Press-pull inward', hint: 'Push open palm forward toward the lens.', holdMs: 0, cooldownMs: 700, contexts: ['idle'], tutorialGroup: 5 },
  { number: 24, id: 'pull_out', name: 'Pull away from camera', category: 'one_hand', defaultAction: 'Extrude outward', hint: 'Pull open palm back away from the lens.', holdMs: 0, cooldownMs: 700, contexts: ['idle'], tutorialGroup: 5 },

  // Two-hand gestures (25–32)
  { number: 25, id: 'two_hand_scale', name: 'Both pinch, spread/close', category: 'two_hand', defaultAction: 'Zoom or scale selection', hint: 'Pinch with both hands and move apart or closer.', holdMs: 0, cooldownMs: 120, contexts: ['idle', 'dragging'], tutorialGroup: 5 },
  { number: 26, id: 'two_hand_rotate', name: 'Both pinch, rotate', category: 'two_hand', defaultAction: 'Rotate view or selection', hint: 'Pinch with both hands and turn like a steering wheel.', holdMs: 0, cooldownMs: 120, contexts: ['idle', 'dragging'], tutorialGroup: 6 },
  { number: 27, id: 'two_hand_pan', name: 'Both pinch, move together', category: 'two_hand', defaultAction: 'Pan view', hint: 'Pinch with both hands and translate together.', holdMs: 0, cooldownMs: 120, contexts: ['idle', 'dragging'], tutorialGroup: 6 },
  { number: 28, id: 'both_palms_open', name: 'Both palms open (held)', category: 'two_hand', defaultAction: 'Reset view', hint: 'Hold both open palms in view.', holdMs: 520, cooldownMs: 1100, contexts: ['idle'], tutorialGroup: 6 },
  { number: 29, id: 'both_fists_apart', name: 'Both fists, apart', category: 'two_hand', defaultAction: 'Explode view', hint: 'Close both fists and pull them apart.', holdMs: 120, cooldownMs: 900, contexts: ['idle'], tutorialGroup: 6 },
  { number: 30, id: 'both_l_frame', name: 'Both L shapes (frame)', category: 'two_hand', defaultAction: 'Box select', hint: 'Make L shapes with both hands like a camera frame.', holdMs: 220, cooldownMs: 850, contexts: ['idle'], tutorialGroup: 6 },

  { number: 31, id: 'palms_together', name: 'Palms together', category: 'two_hand', defaultAction: 'Hide / unhide selection', hint: 'Bring both open palms together at centre.', holdMs: 360, cooldownMs: 950, contexts: ['idle'], tutorialGroup: 7 },
  { number: 32, id: 'cross_index_delete', name: 'Crossed index fingers', category: 'two_hand', defaultAction: 'Delete (confirm: thumbs up)', hint: 'Cross both index fingers like an X, then thumbs up.', holdMs: 320, cooldownMs: 1200, contexts: ['idle'], destructive: true, requiresConfirm: 'thumbs_up', tutorialGroup: 7 },
];

export const GESTURE_LABELS: Record<GestureName, string> = {
  none: 'Idle',
  pinch: 'Thumb–index pinch',
  double_pinch: 'Double pinch',
  pinch_middle: 'Thumb–middle pinch',
  pinch_ring: 'Thumb–ring pinch',
  pinch_little: 'Thumb–little pinch',
  open_palm: 'Open palm',
  fist: 'Closed fist',
  fist_twist: 'Fist twist',
  point: 'Index point',
  two_finger: 'Two fingers',
  three_finger: 'Three fingers',
  four_finger: 'Four fingers',
  thumbs_up: 'Thumbs up',
  thumbs_down: 'Thumbs down',
  l_shape: 'L shape',
  ok_sign: 'OK sign',
  pinky_up: 'Little finger up',
  rock_sign: 'Rock sign',
  call_sign: 'Call sign',
  swipe_left: 'Swipe left',
  swipe_right: 'Swipe right',
  swipe_up: 'Swipe up',
  swipe_down: 'Swipe down',
  circle_draw: 'Circle draw',
  push_in: 'Push in',
  pull_out: 'Pull out',
  two_hand_scale: 'Two-hand scale',
  two_hand_rotate: 'Two-hand rotate',
  two_hand_pan: 'Two-hand pan',
  two_hand_transform: 'Two-hand transform',
  both_palms_open: 'Both palms open',
  both_fists_apart: 'Both fists apart',
  both_l_frame: 'Both L frame',
  palms_together: 'Palms together',
  cross_index_delete: 'Crossed index (Delete)',
};

export const CATALOG_BY_ID: Partial<Record<GestureName, GestureCatalogEntry>> = Object.fromEntries(
  GESTURE_CATALOG.map((e) => [e.id, e]),
);
