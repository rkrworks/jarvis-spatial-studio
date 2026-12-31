/**
 * 3D hand feature extraction adapted from open-source-hands (MIT License, © 2026 abouchedidxcode).
 * Uses true 3D MediaPipe worldLandmarks (metres) for rotation-proof finger curl & spacing,
 * with aspect-corrected screen directions for pointing, thumb orientation, and palm normal.
 */
import type { Handedness, Landmark3D } from '../types/spatial';

export const L = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

const CHAINS = [
  [0, 1, 2, 3, 4],
  [0, 5, 6, 7, 8],
  [0, 9, 10, 11, 12],
  [0, 13, 14, 15, 16],
  [0, 17, 18, 19, 20],
] as const;

const FINGER_BEND = { straight: 0.45, curled: 3.1 };
const THUMB_BEND = { straight: 0.35, curled: 1.5 };

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

const sub = (a: Landmark3D, b: Landmark3D): Landmark3D => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Landmark3D, b: Landmark3D): number => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: Landmark3D): number => Math.sqrt(dot(a, a));
const dist = (a: Landmark3D, b: Landmark3D): number => len(sub(a, b));
const cross = (a: Landmark3D, b: Landmark3D): Landmark3D => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

function jointBendRad(a: Landmark3D, b: Landmark3D, c: Landmark3D): number {
  const u = sub(b, a);
  const v = sub(c, b);
  const lu = len(u);
  const lv = len(v);
  if (lu < 1e-9 || lv < 1e-9) return 0;
  return Math.acos(Math.max(-1, Math.min(1, dot(u, v) / (lu * lv))));
}

const unit2 = (x: number, y: number) => {
  const l = Math.hypot(x, y) || 1;
  return { x: x / l, y: y / l };
};

const angle2 = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y)));

export interface HandPoseFeatures {
  /** 0 = straight, 1 = curled for [thumb, index, middle, ring, pinky]. */
  curl: [number, number, number, number, number];
  /** 1 = thumb sticking away from palm, 0 = tucked against palm. */
  thumbOut: number;
  /** True 3D tip gaps in metres from thumb tip to [index, middle, ring, pinky] tips. */
  tipGapM: [number, number, number, number];
  /** Spread angle (radians) between adjacent fingers [idx-mid, mid-ring, ring-pinky]. */
  spread: [number, number, number];
  /** +1 facing camera, -1 back of hand facing camera. */
  facing: number;
  /** In-plane wrist→middleMCP roll angle (radians). */
  roll: number;
  /** Unit image-plane index direction (aspect-corrected). */
  pointDir: { x: number; y: number };
  /** Unit image-plane thumb direction (aspect-corrected). */
  thumbDir: { x: number; y: number };
  /** Palm centre in normalized screen space. */
  center: { x: number; y: number };
  /** Aspect-corrected palm width (index MCP → pinky MCP). */
  palmWidth: number;
  /** Aspect-corrected palm length (wrist → middle MCP). */
  palmLength: number;
  /** 0 = closed fist, 1 = all four fingers straight. */
  openness: number;
  /** True when all 4 non-thumb fingers are clearly curled (fist guard). */
  isFist: boolean;
}

export function extractPoseFeatures(
  landmarks: ReadonlyArray<Landmark3D>,
  worldLandmarks: ReadonlyArray<Landmark3D>,
  handedness: Handedness,
  aspect = 16 / 9,
): HandPoseFeatures {
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const hasWorld = worldLandmarks.length >= 21;
  // Never halve Z depth! Use true metric worldLandmarks when present.
  const P: ReadonlyArray<Landmark3D> = hasWorld
    ? worldLandmarks
    : landmarks.map((p) => ({ x: p.x * safeAspect, y: p.y, z: p.z * safeAspect }));
  const S = landmarks;

  const palmLen3D = Math.max(dist(P[L.WRIST], P[L.MIDDLE_MCP]), 1e-6);
  const curl: [number, number, number, number, number] = [0, 0, 0, 0, 0];

  for (let f = 0; f < 5; f++) {
    const c = CHAINS[f];
    if (f === 0) {
      const b = jointBendRad(P[c[1]], P[c[2]], P[c[3]]) + jointBendRad(P[c[2]], P[c[3]], P[c[4]]);
      curl[0] = clamp01((b - THUMB_BEND.straight) / (THUMB_BEND.curled - THUMB_BEND.straight));
    } else {
      const b =
        0.5 * jointBendRad(P[c[0]], P[c[1]], P[c[2]]) +
        jointBendRad(P[c[1]], P[c[2]], P[c[3]]) +
        jointBendRad(P[c[2]], P[c[3]], P[c[4]]);
      curl[f] = clamp01((b - FINGER_BEND.straight) / (FINGER_BEND.curled - FINGER_BEND.straight));
    }
  }

  const tOut = Math.min(dist(P[L.THUMB_TIP], P[L.INDEX_MCP]), dist(P[L.THUMB_TIP], P[L.MIDDLE_MCP]) * 1.15) / palmLen3D;
  const thumbOut = smoothstep(0.32, 0.62, tOut) * (1 - 0.5 * smoothstep(0.6, 1, curl[0]));

  const tipGapM: [number, number, number, number] = [
    dist(P[L.THUMB_TIP], P[L.INDEX_TIP]),
    dist(P[L.THUMB_TIP], P[L.MIDDLE_TIP]),
    dist(P[L.THUMB_TIP], P[L.RING_TIP]),
    dist(P[L.THUMB_TIP], P[L.PINKY_TIP]),
  ];

  const dir = (m: number, t: number) => unit2((S[t].x - S[m].x) * safeAspect, S[t].y - S[m].y);
  const dI = dir(L.INDEX_MCP, L.INDEX_TIP);
  const dM = dir(L.MIDDLE_MCP, L.MIDDLE_TIP);
  const dR = dir(L.RING_MCP, L.RING_TIP);
  const dP = dir(L.PINKY_MCP, L.PINKY_TIP);
  const spread: [number, number, number] = [angle2(dI, dM), angle2(dM, dR), angle2(dR, dP)];

  const n = cross(sub(P[L.INDEX_MCP], P[L.WRIST]), sub(P[L.PINKY_MCP], P[L.WRIST]));
  const nl = len(n) || 1;
  const facing = (handedness === 'Right' ? 1 : -1) * (n.z / nl);

  const up = unit2((S[L.MIDDLE_MCP].x - S[L.WRIST].x) * safeAspect, S[L.MIDDLE_MCP].y - S[L.WRIST].y);
  const roll = Math.atan2(up.x, -up.y);
  const thumbDir = unit2((S[L.THUMB_TIP].x - S[L.THUMB_MCP].x) * safeAspect, S[L.THUMB_TIP].y - S[L.THUMB_MCP].y);

  const center = {
    x: (S[0].x + S[5].x + S[9].x + S[13].x + S[17].x) / 5,
    y: (S[0].y + S[5].y + S[9].y + S[13].y + S[17].y) / 5,
  };
  const palmWidth = Math.max(0.025, Math.hypot((S[L.INDEX_MCP].x - S[L.PINKY_MCP].x) * safeAspect, S[L.INDEX_MCP].y - S[L.PINKY_MCP].y));
  const palmLength = Math.max(0.025, Math.hypot((S[L.MIDDLE_MCP].x - S[L.WRIST].x) * safeAspect, S[L.MIDDLE_MCP].y - S[L.WRIST].y));
  const openness = 1 - (curl[1] + curl[2] + curl[3] + curl[4]) / 4;
  const isFist = curl[1] > 0.62 && curl[2] > 0.62 && curl[3] > 0.62 && curl[4] > 0.62;

  return {
    curl,
    thumbOut,
    tipGapM,
    spread,
    facing,
    roll,
    pointDir: dI,
    thumbDir,
    center,
    palmWidth,
    palmLength,
    openness,
    isFist,
  };
}
