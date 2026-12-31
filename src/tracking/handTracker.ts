import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { Handedness, Landmark3D, TrackedHand, TrackingStatus } from '../types/spatial';
import { clamp } from '../geometry/math';
import { HandLandmarkSmoother } from './oneEuroFilter';

/** MediaPipe 21-landmark hand bone connections for glowing skeleton rendering. */
export const HAND_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],       // Thumb
  [0, 5], [5, 6], [6, 7], [7, 8],       // Index
  [5, 9], [9, 10], [10, 11], [11, 12],  // Middle
  [9, 13], [13, 14], [14, 15], [15, 16], // Ring
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20], // Pinky & palm
];

export const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;

const LOCAL_WASM_PATH = '/mediapipe/wasm';
const LOCAL_MODEL_PATH = '/mediapipe/hand_landmarker.task';
const CDN_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const CDN_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const OCCLUSION_HOLD_MS = 220;

export function computeFingerExtensions(lm: ReadonlyArray<Landmark3D>): [number, number, number, number, number] {
  if (lm.length < 21) return [0, 0, 0, 0, 0];
  const wrist = lm[0];
  const dist = (a: Landmark3D, b: Landmark3D) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.65);

  const palmSize = Math.max(0.04, dist(wrist, lm[9]));

  // Thumb: compare distance from thumb tip to pinky MCP (17) vs thumb IP (3) to pinky MCP
  const thumbTipPinky = dist(lm[4], lm[17]);
  const thumbMcpPinky = dist(lm[2], lm[17]);
  const thumbExt = clamp((thumbTipPinky - thumbMcpPinky) / (palmSize * 0.62), 0, 1);

  const fingerExt = (mcp: number, pip: number, tip: number): number => {
    const tipToWrist = dist(lm[tip], wrist);
    const pipToWrist = dist(lm[pip], wrist);
    const mcpToWrist = dist(lm[mcp], wrist);
    const ratio = (tipToWrist - pipToWrist) / Math.max(0.02, palmSize * 0.45);
    const span = (tipToWrist - mcpToWrist) / Math.max(0.03, palmSize * 0.68);
    return clamp(ratio * 0.6 + span * 0.5, 0, 1);
  };

  return [
    thumbExt,
    fingerExt(5, 6, 8),
    fingerExt(9, 10, 12),
    fingerExt(13, 14, 16),
    fingerExt(17, 18, 20),
  ];
}

export function deriveTrackedHand(
  handedness: Handedness,
  score: number,
  landmarks: Landmark3D[],
  worldLandmarks: Landmark3D[],
  timestampMs: number,
  occluded = false,
): TrackedHand {
  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const ringMcp = landmarks[13];
  const pinkyMcp = landmarks[17];

  const palmCenter: Landmark3D = {
    x: (wrist.x + indexMcp.x + middleMcp.x + ringMcp.x + pinkyMcp.x) / 5,
    y: (wrist.y + indexMcp.y + middleMcp.y + ringMcp.y + pinkyMcp.y) / 5,
    z: (wrist.z + indexMcp.z + middleMcp.z + ringMcp.z + pinkyMcp.z) / 5,
  };

  const palmScale = Math.max(0.03, Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y));
  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const pinchDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y, (thumbTip.z - indexTip.z) * 0.5);
  const pinchRatio = pinchDist / palmScale;
  const pinchPoint: Landmark3D = {
    x: (thumbTip.x + indexTip.x) * 0.5,
    y: (thumbTip.y + indexTip.y) * 0.5,
    z: (thumbTip.z + indexTip.z) * 0.5,
  };
  const rollAngle = Math.atan2(middleMcp.y - wrist.y, middleMcp.x - wrist.x);

  return {
    handedness,
    score,
    landmarks,
    worldLandmarks,
    palmCenter,
    indexTip,
    thumbTip,
    pinchRatio,
    pinchPoint,
    fingerExtensions: computeFingerExtensions(landmarks),
    rollAngle,
    palmScale,
    lastSeenMs: timestampMs,
    occluded,
  };
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private status: TrackingStatus = 'idle';
  private smoothers: Record<Handedness, HandLandmarkSmoother> = {
    Left: new HandLandmarkSmoother(1.6, 0.1),
    Right: new HandLandmarkSmoother(1.6, 0.1),
  };
  private lastHands: Partial<Record<Handedness, TrackedHand>> = {};
  private lastVideoTime = -1;
  private onStatus?: (status: TrackingStatus, message?: string) => void;
  private lastDetectMs = 0;

  constructor(onStatus?: (status: TrackingStatus, message?: string) => void) {
    this.onStatus = onStatus;
  }

  setSmoothing(minCutoff: number, beta: number): void {
    this.smoothers.Left.setParams(minCutoff, beta);
    this.smoothers.Right.setParams(minCutoff, beta);
  }

  getLastDetectMs(): number {
    return this.lastDetectMs;
  }

  getStatus(): TrackingStatus {
    return this.status;
  }

  async load(): Promise<boolean> {
    if (this.landmarker) return true;
    this.setStatus('loading_model', 'Loading MediaPipe Hand Landmarker locally…');

    const tryInit = async (wasmPath: string, modelPath: string, delegate: 'GPU' | 'CPU') => {
      const vision = await FilesetResolver.forVisionTasks(wasmPath);
      return HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: modelPath,
          delegate,
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    };

    try {
      // Check whether local model exists to avoid unnecessary 404 logs
      const localCheck = await fetch(LOCAL_MODEL_PATH, { method: 'HEAD' }).catch(() => null);
      const modelUrl = localCheck?.ok ? LOCAL_MODEL_PATH : CDN_MODEL_PATH;
      const wasmUrl = localCheck?.ok ? LOCAL_WASM_PATH : CDN_WASM_PATH;

      try {
        this.landmarker = await tryInit(wasmUrl, modelUrl, 'GPU');
      } catch {
        // Fallback gracefully to CPU delegate (important for older Intel GPUs / headless)
        this.landmarker = await tryInit(wasmUrl, modelUrl, 'CPU');
      }

      this.setStatus('ready', localCheck?.ok ? 'Local model ready.' : 'Hand tracker ready (CDN model).');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize MediaPipe Hand Landmarker.';
      this.setStatus('error', msg);
      return false;
    }
  }

  detect(video: HTMLVideoElement, timestampMs: number, mirror: boolean): TrackedHand[] {
    if (!this.landmarker || video.readyState < 2 || video.videoWidth === 0) {
      return this.coastOccludedHands(timestampMs);
    }
    if (video.currentTime === this.lastVideoTime) {
      return Object.values(this.lastHands).filter((h): h is TrackedHand => Boolean(h));
    }
    this.lastVideoTime = video.currentTime;

    const t0 = performance.now();
    const res = this.landmarker.detectForVideo(video, timestampMs);
    this.lastDetectMs = performance.now() - t0;

    const seen = new Set<Handedness>();
    const detected: TrackedHand[] = [];

    const count = res.landmarks?.length ?? 0;
    for (let i = 0; i < count; i++) {
      const rawLm: NormalizedLandmark[] = res.landmarks[i];
      const rawWorld: NormalizedLandmark[] = res.worldLandmarks?.[i] ?? rawLm;
      const cat = res.handednesses?.[i]?.[0];
      // MediaPipe reports handedness from the unmirrored camera frame perspective.
      // When mirrored for intuitive webcam viewing, swap Left/Right labels so the user's real left hand reads "Left".
      let label: Handedness = cat?.categoryName === 'Left' ? 'Left' : 'Right';
      if (mirror) {
        label = label === 'Left' ? 'Right' : 'Left';
      }
      if (seen.has(label)) {
        label = label === 'Left' ? 'Right' : 'Left';
      }
      seen.add(label);

      const flippedLm: Landmark3D[] = rawLm.map((p) => ({
        x: mirror ? 1 - p.x : p.x,
        y: p.y,
        z: p.z,
        visibility: p.visibility,
      }));
      const smoothedLm = this.smoothers[label].smooth(flippedLm, timestampMs);
      const worldLm: Landmark3D[] = rawWorld.map((p) => ({
        x: mirror ? -p.x : p.x,
        y: p.y,
        z: p.z,
      }));
      const hand = deriveTrackedHand(label, cat?.score ?? 0.85, smoothedLm, worldLm, timestampMs, false);
      this.lastHands[label] = hand;
      detected.push(hand);
    }

    // Handle brief occlusion gracefully
    for (const side of ['Left', 'Right'] as const) {
      if (seen.has(side)) continue;
      const prev = this.lastHands[side];
      if (prev && timestampMs - prev.lastSeenMs <= OCCLUSION_HOLD_MS) {
        detected.push({ ...prev, occluded: true });
      } else if (prev) {
        delete this.lastHands[side];
        this.smoothers[side].reset();
      }
    }

    if (detected.length > 0) {
      this.setStatus('tracking');
    } else if (this.status === 'tracking') {
      this.setStatus('lost', 'Tracking lost — bring hands into frame.');
    } else if (this.status === 'ready') {
      this.setStatus('ready');
    }

    return detected;
  }

  private coastOccludedHands(timestampMs: number): TrackedHand[] {
    const out: TrackedHand[] = [];
    for (const side of ['Left', 'Right'] as const) {
      const prev = this.lastHands[side];
      if (prev && timestampMs - prev.lastSeenMs <= OCCLUSION_HOLD_MS) {
        out.push({ ...prev, occluded: true });
      } else if (prev) {
        delete this.lastHands[side];
        this.smoothers[side].reset();
      }
    }
    return out;
  }

  reset(): void {
    this.lastHands = {};
    this.smoothers.Left.reset();
    this.smoothers.Right.reset();
    this.lastVideoTime = -1;
  }

  dispose(): void {
    this.reset();
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.setStatus('idle');
  }

  private setStatus(status: TrackingStatus, message?: string): void {
    if (this.status !== status || message) {
      this.status = status;
      this.onStatus?.(status, message);
    }
  }
}
