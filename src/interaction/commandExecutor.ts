import type { CommandExecutionResult, SafeAppCommand, Vec3 } from '../types/spatial';
import { computeObjectMetrics } from '../geometry/measurements';
import { degToRad } from '../geometry/math';
import { formatArea, formatLength, formatVolume, unitToMeters } from '../geometry/units';
import { useSceneStore } from '../scene/sceneStore';

export function executeSafeCommand(cmd: SafeAppCommand): CommandExecutionResult {
  const store = useSceneStore.getState();
  const ws = store.getActiveWorkspace();
  const activeObj = ws.objects.find((o) => o.id === store.selectedIds[0]);

  switch (cmd.type) {
    case 'create_primitive': {
      const kind = cmd.primitive ?? 'box';
      const offset = (ws.objects.length % 5) * 0.35 - 0.7;
      const obj = store.addObject(kind, {
        position: [offset, kind === 'plane' ? 0.005 : 0.6, 0],
      });
      return { ok: true, message: `Created ${obj.name}.`, command: cmd };
    }

    case 'set_dimension': {
      if (!activeObj || activeObj.kind === 'group') {
        return { ok: false, message: 'Select an object first to set its dimensions.' };
      }
      if (activeObj.locked) {
        return { ok: false, message: `"${activeObj.name}" is locked. Unlock it first.` };
      }
      const unit = cmd.unit ?? ws.unit;
      const meters = unitToMeters(cmd.value ?? 1, unit, ws.calibrationFactor);
      const dim = cmd.dimension ?? 'width';

      if (activeObj.kind === 'box') {
        const nextParams = { ...activeObj.params };
        if (dim === 'width') nextParams.width = Math.max(0.02, meters);
        else if (dim === 'height') nextParams.height = Math.max(0.02, meters);
        else if (dim === 'depth') nextParams.depth = Math.max(0.02, meters);
        else {
          nextParams.width = Math.max(0.02, meters);
          nextParams.depth = Math.max(0.02, meters);
        }
        store.updateObject(activeObj.id, { params: nextParams }, true);
      } else if (activeObj.kind === 'sphere' || activeObj.kind === 'cone' || activeObj.kind === 'pyramid') {
        // B5: width/depth/diameter map to axis-aligned bounding width (4-sided rotated pyramid has width = r * sqrt(2)).
        if (dim === 'height' && (activeObj.kind === 'cone' || activeObj.kind === 'pyramid')) {
          store.updateObject(activeObj.id, { params: { height: Math.max(0.02, meters) } }, true);
        } else {
          const isSquarePyramid = activeObj.kind === 'pyramid' && (activeObj.params.sides ?? 4) === 4;
          const r =
            dim === 'radius'
              ? meters
              : isSquarePyramid
                ? meters / Math.SQRT2
                : meters * 0.5;
          store.updateObject(activeObj.id, { params: { radius: Math.max(0.02, r) } }, true);
        }
      } else if (activeObj.kind === 'torus') {
        // B5: outer width/depth/diameter of torus = 2 * (radius + tube)
        if (dim === 'height') {
          store.updateObject(activeObj.id, { params: { tube: Math.max(0.01, meters * 0.5) } }, true);
        } else if (dim === 'radius') {
          store.updateObject(activeObj.id, { params: { radius: Math.max(0.02, meters) } }, true);
        } else {
          const tube = activeObj.params.tube ?? 0.18;
          const r = Math.max(0.04, meters * 0.5 - tube);
          store.updateObject(activeObj.id, { params: { radius: r } }, true);
        }
      } else if (activeObj.kind === 'cylinder') {
        if (dim === 'height') {
          store.updateObject(activeObj.id, { params: { height: Math.max(0.02, meters) } }, true);
        } else {
          const r = dim === 'radius' ? meters : meters * 0.5;
          store.updateObject(activeObj.id, { params: { radiusTop: r, radiusBottom: r, radius: r } }, true);
        }
      } else {
        const metrics = computeObjectMetrics(activeObj);
        const current = dim === 'width' ? metrics.width : dim === 'height' ? metrics.height : metrics.depth;
        if (current > 1e-4) {
          const factor = meters / current;
          const s: Vec3 = [...activeObj.scale];
          if (dim === 'width') s[0] *= factor;
          else if (dim === 'height') s[1] *= factor;
          else s[2] *= factor;
          store.updateObject(activeObj.id, { scale: s }, true);
        }
      }

      return {
        ok: true,
        message: `Set ${activeObj.name} ${dim} to ${formatLength(meters, unit, ws.calibrationFactor, ws.scaleCalibrated)}.`,
        command: cmd,
      };
    }

    case 'rotate_object': {
      if (!activeObj) return { ok: false, message: 'Select an object to rotate.' };
      const axis = cmd.axis ?? 'y';
      const deltaRad = degToRad(cmd.degrees ?? 45);
      if (activeObj.locked) {
        return { ok: false, message: `"${activeObj.name}" is locked. Unlock it first.` };
      }
      const rot: Vec3 = [...activeObj.rotation];
      const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      rot[idx] = cmd.relative === false ? deltaRad : rot[idx] + deltaRad;
      store.updateObject(activeObj.id, { rotation: rot }, true);
      return {
        ok: true,
        message: `Rotated ${activeObj.name} ${cmd.degrees ?? 45}° on ${axis.toUpperCase()}.`,
        command: cmd,
      };
    }

    case 'scale_object': {
      if (!activeObj) return { ok: false, message: 'Select an object to scale.' };
      if (activeObj.locked) return { ok: false, message: `"${activeObj.name}" is locked.` };
      const v = cmd.value ?? 1;
      const scale: Vec3 = cmd.relative
        ? [activeObj.scale[0] * v, activeObj.scale[1] * v, activeObj.scale[2] * v]
        : [v, v, v];
      store.updateObject(activeObj.id, { scale }, true);
      return { ok: true, message: `Scaled ${activeObj.name} (${v.toFixed(2)}×).`, command: cmd };
    }

    case 'set_position': {
      if (!activeObj || !cmd.vector) return { ok: false, message: 'Select an object to move.' };
      if (activeObj.locked) return { ok: false, message: `"${activeObj.name}" is locked.` };
      const unit = cmd.unit ?? ws.unit;
      const dx = unitToMeters(cmd.vector[0], unit, ws.calibrationFactor);
      const dy = unitToMeters(cmd.vector[1], unit, ws.calibrationFactor);
      const dz = unitToMeters(cmd.vector[2], unit, ws.calibrationFactor);
      const pos: Vec3 = cmd.relative
        ? [activeObj.position[0] + dx, activeObj.position[1] + dy, activeObj.position[2] + dz]
        : [dx, dy, dz];
      store.updateObject(activeObj.id, { position: pos }, true);
      return { ok: true, message: `Moved ${activeObj.name}.`, command: cmd };
    }

    case 'duplicate_selected': {
      const r = store.duplicateSelected();
      return { ok: r.ok, message: r.message, command: cmd };
    }

    case 'delete_selected': {
      const r = store.deleteSelected();
      return { ok: r.ok, message: r.message, command: cmd };
    }

    case 'mirror_selected': {
      const r = store.mirrorSelected(cmd.axis ?? 'x');
      return { ok: r.ok, message: r.message, command: cmd };
    }

    case 'subdivide_selected': {
      const r = store.subdivideSelected();
      return { ok: r.ok, message: r.message, command: cmd };
    }

    case 'measure_mode':
      store.setActiveTool('measure_distance');
      return { ok: true, message: 'Distance measurement active. Pick two points.', command: cmd };

    case 'set_tool':
      if (cmd.tool) store.setActiveTool(cmd.tool);
      return { ok: true, message: `Switched to ${cmd.tool ?? 'select'} tool.`, command: cmd };

    case 'show_volume': {
      if (!activeObj || activeObj.kind === 'group') {
        return { ok: false, message: 'Select a solid mesh to inspect volume.' };
      }
      const metrics = computeObjectMetrics(activeObj);
      store.setInspectorOpen(true);
      store.setInspectorTab('measure');
      return {
        ok: true,
        message: `${activeObj.name}: Vol ${formatVolume(metrics.volume, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)} · Area ${formatArea(metrics.surfaceArea, ws.unit, ws.calibrationFactor, ws.scaleCalibrated)}`,
        command: cmd,
      };
    }

    case 'set_unit':
      if (cmd.unit) store.setUnit(cmd.unit);
      return { ok: true, message: `Units set to ${cmd.unit}.`, command: cmd };

    case 'set_mode':
      if (cmd.mode) store.setWorkspaceMode(cmd.mode);
      return { ok: true, message: `Switched to ${cmd.mode} mode.`, command: cmd };

    case 'undo':
      store.undo();
      return { ok: true, message: 'Undo applied.', command: cmd };

    case 'redo':
      store.redo();
      return { ok: true, message: 'Redo applied.', command: cmd };

    case 'focus_selected':
      store.requestFocusSelected();
      return { ok: true, message: 'Focused camera on selection.', command: cmd };

    case 'select_all':
      store.selectAll();
      return { ok: true, message: 'Selected all objects.', command: cmd };

    case 'clear_measurements':
      store.clearMeasurements();
      return { ok: true, message: 'Cleared measurements.', command: cmd };

    case 'save_scene':
      store.saveToStorage();
      return { ok: true, message: 'Workspace saved locally.', command: cmd };
  }
}
