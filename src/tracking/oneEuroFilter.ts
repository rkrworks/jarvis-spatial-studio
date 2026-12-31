/**
 * One-Euro adaptive low-pass filter (Casiez et al., CHI 2012).
 * Suppresses high-frequency landmark jitter at rest while preserving low latency
 * during fast intentional hand movement.
 */
class LowPassFilter {
  private y: number | null = null;
  private s: number | null = null;

  filter(value: number, alpha: number): number {
    if (this.y === null || this.s === null) {
      this.s = value;
    } else {
      this.s = alpha * value + (1 - alpha) * this.s;
    }
    this.y = value;
    return this.s;
  }

  lastValue(): number {
    return this.y ?? 0;
  }

  hasLast(): boolean {
    return this.y !== null;
  }

  reset(): void {
    this.y = null;
    this.s = null;
  }
}

function smoothingAlpha(cutoff: number, dt: number): number {
  const tau = 1.0 / (2 * Math.PI * Math.max(0.01, cutoff));
  return 1.0 / (1.0 + tau / Math.max(1e-4, dt));
}

export class OneEuroFilter {
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastTimeSec: number | null = null;

  minCutoff: number;
  beta: number;
  dCutoff: number;

  constructor(minCutoff = 1.4, beta = 0.08, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  filter(value: number, timestampMs: number): number {
    const tSec = timestampMs / 1000;
    if (this.lastTimeSec === null) {
      this.lastTimeSec = tSec;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }
    const dt = Math.max(1 / 240, Math.min(0.25, tSec - this.lastTimeSec));
    this.lastTimeSec = tSec;

    const prev = this.xFilter.hasLast() ? this.xFilter.lastValue() : value;
    const dx = (value - prev) / dt;
    const edx = this.dxFilter.filter(dx, smoothingAlpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xFilter.filter(value, smoothingAlpha(cutoff, dt));
  }

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTimeSec = null;
  }
}

export class HandLandmarkSmoother {
  private filters: Array<[OneEuroFilter, OneEuroFilter, OneEuroFilter]> = [];
  private minCutoff: number;
  private beta: number;

  constructor(minCutoff = 1.5, beta = 0.09) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.init();
  }

  private init(): void {
    this.filters = Array.from({ length: 21 }, () => [
      new OneEuroFilter(this.minCutoff, this.beta),
      new OneEuroFilter(this.minCutoff, this.beta),
      new OneEuroFilter(this.minCutoff, this.beta),
    ]);
  }

  setParams(minCutoff: number, beta: number): void {
    this.minCutoff = minCutoff;
    this.beta = beta;
    for (const triplet of this.filters) {
      for (const f of triplet) {
        f.minCutoff = minCutoff;
        f.beta = beta;
      }
    }
  }

  smooth(landmarks: ReadonlyArray<{ x: number; y: number; z: number }>, timestampMs: number) {
    return landmarks.map((lm, i) => {
      const f = this.filters[i];
      return {
        x: f[0].filter(lm.x, timestampMs),
        y: f[1].filter(lm.y, timestampMs),
        z: f[2].filter(lm.z, timestampMs),
      };
    });
  }

  reset(): void {
    for (const triplet of this.filters) {
      for (const f of triplet) {
        f.reset();
      }
    }
  }
}
