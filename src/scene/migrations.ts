import {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  type MeasurementRecord,
  type SceneObjectData,
  type SceneWorkspace,
  type UnitKind,
  type Vec3,
} from '../types/spatial';

const VALID_UNITS = new Set<UnitKind>(['mm', 'cm', 'm', 'in']);
const VALID_KINDS = new Set([
  'box', 'sphere', 'cylinder', 'cone', 'pyramid', 'torus', 'plane',
  'polygon', 'extrusion', 'sketch', 'custom_mesh', 'group',
]);

/** B24: Strict schema validator for imported workspace JSON files. */
export function validateWorkspacePayload(raw: unknown): { ok: true; workspace: SceneWorkspace } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'File must contain a JSON object.' };
  }
  const src = raw as Record<string, unknown>;
  if (!Array.isArray(src.objects)) {
    return { ok: false, error: 'Workspace JSON is missing an "objects" array.' };
  }
  for (let i = 0; i < src.objects.length; i++) {
    const o = src.objects[i];
    if (!o || typeof o !== 'object') {
      return { ok: false, error: `Object #${i + 1} is not a valid object.` };
    }
    const rec = o as Record<string, unknown>;
    if (typeof rec.id !== 'string' || !rec.id.trim()) {
      return { ok: false, error: `Object #${i + 1} is missing a string "id".` };
    }
    if (typeof rec.kind !== 'string' || !VALID_KINDS.has(rec.kind)) {
      return { ok: false, error: `Object #${i + 1} has unsupported kind "${String(rec.kind)}".` };
    }
    if (rec.position !== undefined && !isFiniteTuple3(rec.position)) {
      return { ok: false, error: `Object "${rec.id}" has invalid position vector.` };
    }
    if (rec.rotation !== undefined && !isFiniteTuple3(rec.rotation)) {
      return { ok: false, error: `Object "${rec.id}" has invalid rotation vector.` };
    }
    if (rec.scale !== undefined && !isFiniteTuple3(rec.scale)) {
      return { ok: false, error: `Object "${rec.id}" has invalid scale vector.` };
    }
  }
  if (src.measurements !== undefined && !Array.isArray(src.measurements)) {
    return { ok: false, error: '"measurements" must be an array when present.' };
  }
  try {
    return { ok: true, workspace: migrateWorkspace(raw) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to migrate workspace.' };
  }
}

function isFiniteTuple3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2])
  );
}

/**
 * Migrate a saved v1/legacy workspace object to CURRENT_WORKSPACE_SCHEMA_VERSION (v2).
 * Preserves existing objects, measurements, and settings while adding `schemaVersion`,
 * `geometryRevision`, normalized `parentId`, and cycle-free hierarchy links.
 */
export function migrateWorkspace(raw: unknown): SceneWorkspace {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Workspace payload must be an object.');
  }
  const src = raw as Partial<SceneWorkspace> & Record<string, unknown>;
  const version = typeof src.schemaVersion === 'number' ? src.schemaVersion : 1;

  const rawObjects: unknown[] = Array.isArray(src.objects) ? src.objects : [];
  const objects: SceneObjectData[] = rawObjects
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
    .map((o, idx) => {
      const id = typeof o.id === 'string' && o.id ? o.id : `obj_migrated_${idx}`;
      return {
        ...(o as unknown as SceneObjectData),
        id,
        name: typeof o.name === 'string' ? o.name : `Object ${idx + 1}`,
        parentId: typeof o.parentId === 'string' ? o.parentId : null,
        position: isFiniteTuple3(o.position) ? ([...o.position] as Vec3) : [0, 0, 0],
        rotation: isFiniteTuple3(o.rotation) ? ([...o.rotation] as Vec3) : [0, 0, 0],
        scale: isFiniteTuple3(o.scale) ? ([...o.scale] as Vec3) : [1, 1, 1],
        color: typeof o.color === 'string' ? o.color : '#22d3ee',
        opacity: typeof o.opacity === 'number' && Number.isFinite(o.opacity) ? o.opacity : 0.3,
        wireframe: Boolean(o.wireframe),
        visible: o.visible !== false,
        locked: Boolean(o.locked),
        params: o.params && typeof o.params === 'object' ? (o.params as SceneObjectData['params']) : {},
        geometryRevision:
          typeof o.geometryRevision === 'number' && o.geometryRevision >= 1
            ? Math.floor(o.geometryRevision)
            : 1,
        createdAt: typeof o.createdAt === 'number' ? o.createdAt : Date.now(),
      };
    });

  // v1 -> v2: repair dangling or self/cyclic parentId references safely
  const idSet = new Set(objects.map((o) => o.id));
  const byId = new Map(objects.map((o) => [o.id, o]));
  for (const obj of objects) {
    if (obj.parentId && (!idSet.has(obj.parentId) || obj.parentId === obj.id)) {
      obj.parentId = null;
      continue;
    }
    const seen = new Set<string>([obj.id]);
    let curr = obj.parentId;
    while (curr) {
      if (seen.has(curr)) {
        obj.parentId = null;
        break;
      }
      seen.add(curr);
      curr = byId.get(curr)?.parentId ?? null;
    }
  }

  const rawMeasurements: unknown[] = Array.isArray(src.measurements) ? src.measurements : [];
  const measurements: MeasurementRecord[] = rawMeasurements
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m, idx) => ({
      id: typeof m.id === 'string' ? m.id : `msr_migrated_${idx}`,
      kind: m.kind === 'angle' || m.kind === 'object_info' ? m.kind : 'distance',
      label: typeof m.label === 'string' ? m.label : `Measurement ${idx + 1}`,
      points: Array.isArray(m.points) ? m.points.filter(isFiniteTuple3) : [],
      attachedObjectIds: Array.isArray(m.attachedObjectIds)
        ? (m.attachedObjectIds as Array<string | null>)
        : undefined,
      localPoints: Array.isArray(m.localPoints) ? (m.localPoints as Array<Vec3 | null>) : undefined,
      value: typeof m.value === 'number' && Number.isFinite(m.value) ? m.value : 0,
      createdAt: typeof m.createdAt === 'number' ? m.createdAt : Date.now(),
    }));

  const unit: UnitKind =
    typeof src.unit === 'string' && VALID_UNITS.has(src.unit as UnitKind)
      ? (src.unit as UnitKind)
      : 'cm';

  // Ensure version upgrades stay deterministic and monotonic
  const migratedVersion = Math.max(version, CURRENT_WORKSPACE_SCHEMA_VERSION);

  return {
    schemaVersion: migratedVersion,
    id: typeof src.id === 'string' && src.id ? src.id : `ws_migrated_${Date.now().toString(36)}`,
    name: typeof src.name === 'string' && src.name.trim() ? src.name : 'Workspace',
    objects,
    measurements,
    gridSize: typeof src.gridSize === 'number' && Number.isFinite(src.gridSize) ? src.gridSize : 12,
    gridDivisions:
      typeof src.gridDivisions === 'number' && Number.isFinite(src.gridDivisions)
        ? src.gridDivisions
        : 24,
    gridStep: typeof src.gridStep === 'number' && Number.isFinite(src.gridStep) ? src.gridStep : 0.25,
    unit,
    scaleCalibrated: Boolean(src.scaleCalibrated),
    calibrationFactor:
      typeof src.calibrationFactor === 'number' && Number.isFinite(src.calibrationFactor) && src.calibrationFactor > 0
        ? src.calibrationFactor
        : 1,
    updatedAt: typeof src.updatedAt === 'number' ? src.updatedAt : Date.now(),
  };
}

export function migrateWorkspaceList(raw: unknown): SceneWorkspace[] {
  if (!Array.isArray(raw)) return [];
  const out: SceneWorkspace[] = [];
  for (const item of raw) {
    try {
      out.push(migrateWorkspace(item));
    } catch {
      // Skip unrecoverable corrupted entries
    }
  }
  return out;
}
