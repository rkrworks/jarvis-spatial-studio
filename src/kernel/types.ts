import type { Vec2 } from '../types/spatial';

export type CadPlaneName = 'XY' | 'XZ' | 'YZ';

export type CadOperation = 'new' | 'fuse' | 'cut' | 'intersect';

export type CadFeatureNode =
  | {
      id: string;
      type: 'box';
      label: string;
      suppressed?: boolean;
      width: number;
      depth: number;
      height: number;
      operation: CadOperation;
      offset?: [number, number, number];
    }
  | {
      id: string;
      type: 'cylinder';
      label: string;
      suppressed?: boolean;
      radius: number;
      height: number;
      operation: CadOperation;
      offset?: [number, number, number];
    }
  | {
      id: string;
      type: 'sketch_extrude';
      label: string;
      suppressed?: boolean;
      plane: CadPlaneName;
      planeOffset: number;
      profile: Vec2[];
      distance: number;
      operation: CadOperation;
    }
  | {
      id: string;
      type: 'fillet';
      label: string;
      suppressed?: boolean;
      radius: number;
    }
  | {
      id: string;
      type: 'chamfer';
      label: string;
      suppressed?: boolean;
      distance: number;
    };

export interface TessellatedSolid {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  edgeLines: Float32Array;
  faceCount: number;
  edgeCount: number;
  volumeMm3?: number;
}

export type CadWorkerRequest =
  | { id: number; kind: 'ping' }
  | { id: number; kind: 'build_timeline'; features: CadFeatureNode[] }
  | { id: number; kind: 'export_step'; features: CadFeatureNode[] }
  | { id: number; kind: 'import_step'; bytes: ArrayBuffer };

export type CadWorkerResponse =
  | { id: number; type: 'progress'; message: string; percent: number }
  | { id: number; type: 'ready' }
  | { id: number; type: 'solid'; solid: TessellatedSolid }
  | { id: number; type: 'step'; bytes: ArrayBuffer }
  | { id: number; type: 'error'; error: string };
