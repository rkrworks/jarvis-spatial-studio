import type { MeasurementRecord, SceneObjectData, UnitKind } from '../types/spatial';

/**
 * Command-based undo/redo history engine with transactions and coalescing/merge (F1).
 * One user action (gizmo drag, pinch grab, typed field edit, or multi-step operation)
 * produces exactly one undo step without cloning the entire workspace per keystroke.
 */

export interface SceneMutationContext {
  getObjects(): SceneObjectData[];
  setObjects(next: SceneObjectData[]): void;
  getMeasurements(): MeasurementRecord[];
  setMeasurements(next: MeasurementRecord[]): void;
  getSelectedIds(): string[];
  setSelectedIds(next: string[]): void;
  getUnit(): UnitKind;
  setUnit(unit: UnitKind): void;
}

export interface HistoryCommand {
  readonly id: string;
  readonly label: string;
  readonly mergeKey?: string;
  readonly timestampMs: number;
  do(ctx: SceneMutationContext): void;
  undo(ctx: SceneMutationContext): void;
  tryMerge?(next: HistoryCommand): boolean;
}

let cmdSeq = 1;
export function nextCommandId(): string {
  return `cmd_${cmdSeq++}`;
}

export function cloneData<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function shallowObjectsEqual(a: SceneObjectData, b: SceneObjectData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Add one or more scene objects. */
export class AddObjectsCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private objects: SceneObjectData[];
  private prevSelected: string[];
  private nextSelected: string[];

  constructor(
    label: string,
    objects: SceneObjectData[],
    prevSelected: string[],
    nextSelected: string[],
  ) {
    this.label = label;
    this.objects = cloneData(objects);
    this.prevSelected = [...prevSelected];
    this.nextSelected = [...nextSelected];
  }

  do(ctx: SceneMutationContext): void {
    const existing = ctx.getObjects();
    const idSet = new Set(existing.map((o) => o.id));
    const additions = cloneData(this.objects.filter((o) => !idSet.has(o.id)));
    ctx.setObjects([...existing, ...additions]);
    ctx.setSelectedIds([...this.nextSelected]);
  }

  undo(ctx: SceneMutationContext): void {
    const removeIds = new Set(this.objects.map((o) => o.id));
    ctx.setObjects(ctx.getObjects().filter((o) => !removeIds.has(o.id)));
    ctx.setSelectedIds([...this.prevSelected]);
  }
}

/** Remove one or more objects while remembering their exact original indices. */
export class RemoveObjectsCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private removed: Array<{ index: number; data: SceneObjectData }> = [];
  private prevSelected: string[];
  private nextSelected: string[];

  constructor(
    label: string,
    targets: ReadonlyArray<{ index: number; data: SceneObjectData }>,
    prevSelected: string[],
    nextSelected: string[],
  ) {
    this.label = label;
    this.removed = targets
      .map((t) => ({ index: t.index, data: cloneData(t.data) }))
      .sort((a, b) => a.index - b.index);
    this.prevSelected = [...prevSelected];
    this.nextSelected = [...nextSelected];
  }

  do(ctx: SceneMutationContext): void {
    const ids = new Set(this.removed.map((r) => r.data.id));
    ctx.setObjects(ctx.getObjects().filter((o) => !ids.has(o.id)));
    ctx.setSelectedIds([...this.nextSelected]);
  }

  undo(ctx: SceneMutationContext): void {
    const list = [...ctx.getObjects()];
    for (const r of this.removed) {
      const idx = Math.min(r.index, list.length);
      list.splice(idx, 0, cloneData(r.data));
    }
    ctx.setObjects(list);
    ctx.setSelectedIds([...this.prevSelected]);
  }
}

/** Patch one object with automatic before/after delta tracking and optional merge coalescing. */
export class UpdateObjectCommand implements HistoryCommand {
  readonly id = nextCommandId();
  timestampMs: number;
  readonly label: string;
  readonly mergeKey?: string;
  readonly objectId: string;
  readonly before: SceneObjectData;
  after: SceneObjectData;

  constructor(
    label: string,
    before: SceneObjectData,
    after: SceneObjectData,
    mergeKey?: string,
    timestampMs = Date.now(),
  ) {
    this.label = label;
    this.objectId = before.id;
    this.before = cloneData(before);
    this.after = cloneData(after);
    this.mergeKey = mergeKey;
    this.timestampMs = timestampMs;
  }

  isNoOp(): boolean {
    return shallowObjectsEqual(this.before, this.after);
  }

  tryMerge(next: HistoryCommand): boolean {
    if (
      !(next instanceof UpdateObjectCommand) ||
      !this.mergeKey ||
      this.mergeKey !== next.mergeKey ||
      this.objectId !== next.objectId
    ) {
      return false;
    }
    if (next.timestampMs - this.timestampMs > 1200) {
      return false;
    }
    this.after = cloneData(next.after);
    this.timestampMs = next.timestampMs;
    return true;
  }

  do(ctx: SceneMutationContext): void {
    const nextData = cloneData(this.after);
    ctx.setObjects(ctx.getObjects().map((o) => (o.id === this.objectId ? nextData : o)));
  }

  undo(ctx: SceneMutationContext): void {
    const prevData = cloneData(this.before);
    ctx.setObjects(ctx.getObjects().map((o) => (o.id === this.objectId ? prevData : o)));
  }
}

/** Replace objects & selection in one atomic step (used by CSG, combine, separate, group, align, distribute). */
export class ReplaceSceneObjectsCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private beforeObjects: SceneObjectData[];
  private afterObjects: SceneObjectData[];
  private beforeSelected: string[];
  private afterSelected: string[];

  constructor(
    label: string,
    beforeObjects: SceneObjectData[],
    afterObjects: SceneObjectData[],
    beforeSelected: string[],
    afterSelected: string[],
  ) {
    this.label = label;
    this.beforeObjects = cloneData(beforeObjects);
    this.afterObjects = cloneData(afterObjects);
    this.beforeSelected = [...beforeSelected];
    this.afterSelected = [...afterSelected];
  }

  do(ctx: SceneMutationContext): void {
    ctx.setObjects(cloneData(this.afterObjects));
    ctx.setSelectedIds([...this.afterSelected]);
  }

  undo(ctx: SceneMutationContext): void {
    ctx.setObjects(cloneData(this.beforeObjects));
    ctx.setSelectedIds([...this.beforeSelected]);
  }
}

/** Add/remove/clear measurements commands. */
export class AddMeasurementCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private measurement: MeasurementRecord;

  constructor(measurement: MeasurementRecord) {
    this.label = `Add ${measurement.label}`;
    this.measurement = cloneData(measurement);
  }

  do(ctx: SceneMutationContext): void {
    ctx.setMeasurements([...ctx.getMeasurements(), cloneData(this.measurement)]);
  }

  undo(ctx: SceneMutationContext): void {
    ctx.setMeasurements(ctx.getMeasurements().filter((m) => m.id !== this.measurement.id));
  }
}

export class RemoveMeasurementsCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private before: MeasurementRecord[];
  private removeIds: Set<string>;

  constructor(label: string, current: MeasurementRecord[], removeIds: ReadonlyArray<string>) {
    this.label = label;
    this.before = cloneData(current);
    this.removeIds = new Set(removeIds);
  }

  do(ctx: SceneMutationContext): void {
    ctx.setMeasurements(ctx.getMeasurements().filter((m) => !this.removeIds.has(m.id)));
  }

  undo(ctx: SceneMutationContext): void {
    ctx.setMeasurements(cloneData(this.before));
  }
}

/** Change workspace display unit (undoable). */
export class SetUnitCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private before: UnitKind;
  private after: UnitKind;

  constructor(before: UnitKind, after: UnitKind) {
    this.label = `Set unit to ${after}`;
    this.before = before;
    this.after = after;
  }

  do(ctx: SceneMutationContext): void {
    ctx.setUnit(this.after);
  }

  undo(ctx: SceneMutationContext): void {
    ctx.setUnit(this.before);
  }
}

/** Group multiple sub-commands into a single undo/redo step. */
export class TransactionCommand implements HistoryCommand {
  readonly id = nextCommandId();
  readonly timestampMs = Date.now();
  readonly label: string;
  private readonly steps: HistoryCommand[];

  constructor(label: string, steps: HistoryCommand[]) {
    this.label = label;
    this.steps = steps;
  }

  do(ctx: SceneMutationContext): void {
    for (const s of this.steps) {
      s.do(ctx);
    }
  }

  undo(ctx: SceneMutationContext): void {
    for (let i = this.steps.length - 1; i >= 0; i--) {
      this.steps[i].undo(ctx);
    }
  }
}

interface ActiveTransaction {
  label: string;
  initialObjects: SceneObjectData[];
  initialMeasurements: MeasurementRecord[];
  initialSelectedIds: string[];
  initialUnit: UnitKind;
  dirty: boolean;
}

export class HistoryManager {
  private past: HistoryCommand[] = [];
  private future: HistoryCommand[] = [];
  private maxSize: number;
  private activeTx: ActiveTransaction | null = null;

  constructor(maxSize = 100) {
    this.maxSize = maxSize;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get pastCount(): number {
    return this.past.length;
  }

  get futureCount(): number {
    return this.future.length;
  }

  getPastLabels(): string[] {
    return this.past.map((c) => c.label);
  }

  getFutureLabels(): string[] {
    return this.future.map((c) => c.label);
  }

  isInTransaction(): boolean {
    return this.activeTx !== null;
  }

  /** Execute a command immediately and push onto the undo stack (or merge with top). */
  execute(cmd: HistoryCommand, ctx: SceneMutationContext): void {
    if (cmd instanceof UpdateObjectCommand && cmd.isNoOp()) {
      return;
    }

    cmd.do(ctx);

    if (this.activeTx) {
      this.activeTx.dirty = true;
      return;
    }

    this.pushExecuted(cmd);
  }

  /** Record an already-applied command onto history (e.g. from a committed transaction). */
  private pushExecuted(cmd: HistoryCommand): void {
    const top = this.past[this.past.length - 1];
    if (top && top.tryMerge?.(cmd)) {
      this.future = [];
      return;
    }
    this.past.push(cmd);
    if (this.past.length > this.maxSize) {
      this.past.shift();
    }
    this.future = [];
  }

  /** Start a transaction so a drag/gesture sequence produces exactly one undo step. */
  beginTransaction(label: string, ctx: SceneMutationContext): void {
    if (this.activeTx) return;
    this.activeTx = {
      label,
      initialObjects: cloneData(ctx.getObjects()),
      initialMeasurements: cloneData(ctx.getMeasurements()),
      initialSelectedIds: [...ctx.getSelectedIds()],
      initialUnit: ctx.getUnit(),
      dirty: false,
    };
  }

  markTransactionDirty(): void {
    if (this.activeTx) this.activeTx.dirty = true;
  }

  /** Commit active transaction. Returns true if history changed; no-ops do NOT clear redo! */
  commitTransaction(ctx: SceneMutationContext): boolean {
    const tx = this.activeTx;
    if (!tx) return false;
    this.activeTx = null;

    const afterObjects = cloneData(ctx.getObjects());
    const afterMeasurements = cloneData(ctx.getMeasurements());
    const afterSelected = [...ctx.getSelectedIds()];
    const afterUnit = ctx.getUnit();

    const objectsChanged = JSON.stringify(tx.initialObjects) !== JSON.stringify(afterObjects);
    const measurementsChanged = JSON.stringify(tx.initialMeasurements) !== JSON.stringify(afterMeasurements);
    const unitChanged = tx.initialUnit !== afterUnit;

    if (!objectsChanged && !measurementsChanged && !unitChanged) {
      return false;
    }

    const steps: HistoryCommand[] = [];
    if (objectsChanged) {
      steps.push(
        new ReplaceSceneObjectsCommand(
          tx.label,
          tx.initialObjects,
          afterObjects,
          tx.initialSelectedIds,
          afterSelected,
        ),
      );
    }
    if (measurementsChanged) {
      const before = tx.initialMeasurements;
      steps.push({
        id: nextCommandId(),
        label: tx.label,
        timestampMs: Date.now(),
        do(c) {
          c.setMeasurements(cloneData(afterMeasurements));
        },
        undo(c) {
          c.setMeasurements(cloneData(before));
        },
      });
    }
    if (unitChanged) {
      steps.push(new SetUnitCommand(tx.initialUnit, afterUnit));
    }

    this.pushExecuted(steps.length === 1 ? steps[0] : new TransactionCommand(tx.label, steps));
    return true;
  }

  /** Revert active transaction cleanly without modifying past or future stacks. */
  cancelTransaction(ctx: SceneMutationContext): void {
    const tx = this.activeTx;
    if (!tx) return;
    this.activeTx = null;
    ctx.setObjects(tx.initialObjects);
    ctx.setMeasurements(tx.initialMeasurements);
    ctx.setSelectedIds(tx.initialSelectedIds);
    ctx.setUnit(tx.initialUnit);
  }

  undo(ctx: SceneMutationContext): HistoryCommand | null {
    if (this.activeTx) {
      this.cancelTransaction(ctx);
    }
    const cmd = this.past.pop();
    if (!cmd) return null;
    cmd.undo(ctx);
    this.future.push(cmd);
    return cmd;
  }

  redo(ctx: SceneMutationContext): HistoryCommand | null {
    if (this.activeTx) {
      this.cancelTransaction(ctx);
    }
    const cmd = this.future.pop();
    if (!cmd) return null;
    cmd.do(ctx);
    this.past.push(cmd);
    return cmd;
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.activeTx = null;
  }
}
