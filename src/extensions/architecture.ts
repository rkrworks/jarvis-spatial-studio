/**
 * Future-ready extension architecture (Phase 8+ roadmap).
 * These typed interfaces define clean module boundaries without claiming
 * unimplemented capabilities are active in the workspace UI.
 */

export interface SceneSnapshotRef {
  readonly sceneId: string;
  readonly objectIds: readonly string[];
}

/** Physics playground extension contract (rigid bodies, gravity, springs, constraints). */
export interface PhysicsEngineAdapter {
  readonly id: string;
  readonly available: boolean;
  step(deltaSeconds: number): void;
  setGravity(gx: number, gy: number, gz: number): void;
  addRigidBody(objectId: string, massKg: number, isStatic: boolean): void;
  removeRigidBody(objectId: string): void;
  reset(): void;
}

/** Mechanical assembly and exploded-view offset contract. */
export interface AssemblyAdapter {
  readonly id: string;
  readonly available: boolean;
  defineAssembly(groupId: string, partIds: readonly string[]): void;
  setExplosionFactor(groupId: string, factor: number): void;
  computePartVectors(groupId: string): Record<string, [number, number, number]>;
}

/** Electronic circuit construction contract (resistors, transistors, ICs, wires). */
export interface CircuitAdapter {
  readonly id: string;
  readonly available: boolean;
  placeComponent(kind: string, position: [number, number, number]): string;
  connectPins(fromPinId: string, toPinId: string): string;
  validateNetlist(): { valid: boolean; issues: string[] };
}

/** Spatial architecture modeling contract (walls, floors, rooms, elevations). */
export interface ArchitectureAdapter {
  readonly id: string;
  readonly available: boolean;
  createWall(start: [number, number, number], end: [number, number, number], height: number, thickness: number): string;
  createFloorFromProfile(points: ReadonlyArray<[number, number]>, elevation: number): string;
}

/** Imagine-to-geometry contract (validated sketch/prompt to parametric mesh recipe). */
export interface ImagineToGeometryAdapter {
  readonly id: string;
  readonly available: boolean;
  proposeGeometrySpec(prompt: string, sketchPoints?: ReadonlyArray<[number, number, number]>): Promise<unknown>;
}

export interface RoadmapCapability {
  readonly id: 'exploded-view' | 'imagine-to-geometry' | 'physics' | 'architecture' | 'circuits';
  readonly title: string;
  readonly summary: string;
  readonly status: 'architecture-ready';
}

export const FUTURE_CAPABILITIES: readonly RoadmapCapability[] = [
  {
    id: 'exploded-view',
    title: 'Exploded-view engineering',
    summary: 'Separate mechanical assemblies along radial or axis vectors and reassemble by gesture.',
    status: 'architecture-ready',
  },
  {
    id: 'imagine-to-geometry',
    title: 'Imagine-to-geometry',
    summary: 'Convert verbal descriptions or 3D air sketches into validated parametric mesh recipes.',
    status: 'architecture-ready',
  },
  {
    id: 'physics',
    title: 'Physics playground',
    summary: 'Rigid-body gravity, collisions, springs, forces, and momentum constraints.',
    status: 'architecture-ready',
  },
  {
    id: 'architecture',
    title: 'Spatial architecture',
    summary: 'Draw walls, floor slabs, and rooms in air with parametric thickness and height.',
    status: 'architecture-ready',
  },
  {
    id: 'circuits',
    title: 'Circuit construction',
    summary: 'Place resistors, transistors, ICs, and routed 3D traces with netlist validation.',
    status: 'architecture-ready',
  },
];
