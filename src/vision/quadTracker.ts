/**
 * Temporal tracker giving detected quadrilaterals stable IDs, exponential corner smoothing,
 * stability hysteresis (`minStableFrames` before selectable), and brief occlusion coasting.
 */
import type { Pt2 } from '../cameraMode/coordinateMap';
import { quadIoU, type DetectedQuad } from './quadDetector';

export interface TrackedQuad extends DetectedQuad {
  id: string;
  ageFrames: number;
  lostFrames: number;
  /** True only once tracked reliably for `minStableFrames` consecutive/recent frames. */
  stable: boolean;
}

export interface QuadTrackerConfig {
  minStableFrames: number;
  maxLostFrames: number;
  smoothingAlpha: number;
  matchIoUThreshold: number;
}

export const DEFAULT_TRACKER_CONFIG: QuadTrackerConfig = {
  minStableFrames: 3,
  maxLostFrames: 4,
  smoothingAlpha: 0.42,
  matchIoUThreshold: 0.35,
};

export class QuadTracker {
  private tracks: TrackedQuad[] = [];
  private nextId = 1;
  private cfg: QuadTrackerConfig;

  constructor(cfg: Partial<QuadTrackerConfig> = {}) {
    this.cfg = { ...DEFAULT_TRACKER_CONFIG, ...cfg };
  }

  setConfig(cfg: Partial<QuadTrackerConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
  }

  reset(): void {
    this.tracks = [];
  }

  update(detections: DetectedQuad[]): TrackedQuad[] {
    const matchedTracks = new Set<string>();
    const a = Math.max(0.08, Math.min(1, this.cfg.smoothingAlpha));

    for (const det of detections) {
      let best: TrackedQuad | null = null;
      let bestScore = -1;

      for (const tr of this.tracks) {
        if (matchedTracks.has(tr.id)) continue;
        const iou = quadIoU(tr.corners, det.corners);
        const cd = Math.hypot(tr.center.x - det.center.x, tr.center.y - det.center.y);
        if (iou >= this.cfg.matchIoUThreshold || (iou >= 0.2 && cd < 0.12)) {
          const score = iou - cd * 0.5;
          if (score > bestScore) {
            bestScore = score;
            best = tr;
          }
        }
      }

      if (best) {
        matchedTracks.add(best.id);
        const corners: [Pt2, Pt2, Pt2, Pt2] = [0, 1, 2, 3].map((i) => ({
          x: best!.corners[i].x + (det.corners[i].x - best!.corners[i].x) * a,
          y: best!.corners[i].y + (det.corners[i].y - best!.corners[i].y) * a,
        })) as [Pt2, Pt2, Pt2, Pt2];

        best.corners = corners;
        best.center = {
          x: (corners[0].x + corners[1].x + corners[2].x + corners[3].x) * 0.25,
          y: (corners[0].y + corners[1].y + corners[2].y + corners[3].y) * 0.25,
        };
        best.aspectRatio = det.aspectRatio;
        best.orientationRad = det.orientationRad;
        best.areaFraction = det.areaFraction;
        best.widthPx = det.widthPx;
        best.heightPx = det.heightPx;
        best.confidence = best.confidence * (1 - a) + det.confidence * a;
        best.kind = det.kind;
        best.ageFrames += 1;
        best.lostFrames = 0;
        best.stable = best.ageFrames >= this.cfg.minStableFrames;
      } else {
        const id = `rect_${this.nextId++}`;
        this.tracks.push({
          ...det,
          id,
          ageFrames: 1,
          lostFrames: 0,
          stable: this.cfg.minStableFrames <= 1,
        });
        matchedTracks.add(id);
      }
    }

    // Age & retire unmatched tracks
    this.tracks = this.tracks.filter((tr) => {
      if (matchedTracks.has(tr.id)) return true;
      tr.lostFrames += 1;
      return tr.lostFrames <= this.cfg.maxLostFrames;
    });

    return this.tracks.map((tr) => ({
      ...tr,
      corners: tr.corners.map((c) => ({ ...c })) as [Pt2, Pt2, Pt2, Pt2],
      center: { ...tr.center },
    }));
  }
}
