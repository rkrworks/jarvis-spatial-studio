import type { CadFeatureNode, CadWorkerRequest, CadWorkerResponse, TessellatedSolid } from './types';

interface PendingCall {
  resolve: (res: CadWorkerResponse) => void;
  reject: (err: Error) => void;
  onProgress?: (message: string, percent: number) => void;
}

/**
 * Lazy-loaded main-thread client for the OpenCascade/replicad Web Worker (F5).
 * Supports progress reporting and clean cancellation via worker termination/restart.
 */
export class GeometryKernelClient {
  private worker: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, PendingCall>();

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./cadWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<CadWorkerResponse>) => {
      const msg = ev.data;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg.message, msg.percent);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.type === 'error') {
        entry.reject(new Error(msg.error));
      } else {
        entry.resolve(msg);
      }
    };
    w.onerror = (ev) => {
      const err = new Error(ev.message || 'CAD worker crashed.');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private call(
    req: CadWorkerRequest,
    onProgress?: (msg: string, percent: number) => void,
    transfer?: Transferable[],
  ): Promise<CadWorkerResponse> {
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject, onProgress });
      if (transfer && transfer.length > 0) {
        worker.postMessage(req, transfer);
      } else {
        worker.postMessage(req);
      }
    });
  }

  async ping(onProgress?: (msg: string, percent: number) => void): Promise<void> {
    await this.call({ id: this.seq++, kind: 'ping' }, onProgress);
  }

  async buildTimeline(
    features: CadFeatureNode[],
    onProgress?: (msg: string, percent: number) => void,
  ): Promise<TessellatedSolid> {
    const res = await this.call({ id: this.seq++, kind: 'build_timeline', features }, onProgress);
    if (res.type !== 'solid') throw new Error('Unexpected kernel response.');
    return res.solid;
  }

  async exportSTEP(
    features: CadFeatureNode[],
    onProgress?: (msg: string, percent: number) => void,
  ): Promise<ArrayBuffer> {
    const res = await this.call({ id: this.seq++, kind: 'export_step', features }, onProgress);
    if (res.type !== 'step') throw new Error('Unexpected kernel response.');
    return res.bytes;
  }

  async importSTEP(
    bytes: ArrayBuffer,
    onProgress?: (msg: string, percent: number) => void,
  ): Promise<TessellatedSolid> {
    const copy = bytes.slice(0);
    const res = await this.call({ id: this.seq++, kind: 'import_step', bytes: copy }, onProgress, [copy]);
    if (res.type !== 'solid') throw new Error('Unexpected kernel response.');
    return res.solid;
  }

  cancelAll(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const p of this.pending.values()) {
      p.reject(new Error('CAD operation cancelled.'));
    }
    this.pending.clear();
  }
}

export const geometryKernel = new GeometryKernelClient();

/** Convert a TessellatedSolid (mm) into normalized scene units (scale=0.01 => 100mm = 1 scene m). */
export function scaledSolidToMeshData(
  solid: TessellatedSolid,
  scale = 0.01,
): { positions: number[]; indices: number[] } {
  const positions = new Array<number>(solid.positions.length);
  for (let i = 0; i < solid.positions.length; i++) {
    positions[i] = solid.positions[i] * scale;
  }
  return { positions, indices: Array.from(solid.indices) };
}
