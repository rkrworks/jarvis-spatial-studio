import * as THREE from 'three';
import type { DrawPlaneKind, SnapResult, Vec3 } from '../types/spatial';
import { clamp } from '../geometry/math';
import { resolveSnapPoint } from '../interaction/snapping';
import { useSceneStore } from '../scene/sceneStore';

/**
 * Dedicated picking & raycasting helper (F4 split from spatialViewport.ts).
 * Operates against the real nested THREE.Group scene graph so world transforms match rendering.
 */
export class ViewportPicker {
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  getDrawingPlane(planeKind: DrawPlaneKind, offset: number): THREE.Plane {
    if (planeKind === 'xy') return new THREE.Plane(new THREE.Vector3(0, 0, 1), -offset);
    if (planeKind === 'yz') return new THREE.Plane(new THREE.Vector3(1, 0, 0), -offset);
    return new THREE.Plane(new THREE.Vector3(0, 1, 0), -offset);
  }

  raycastWorkspace(
    ndc: THREE.Vector2,
    camera: THREE.Camera,
    pickableMeshes: THREE.Mesh[],
    forceDrawPlane = false,
  ): SnapResult | null {
    const store = useSceneStore.getState();
    const ws = store.getActiveWorkspace();
    this.raycaster.setFromCamera(ndc, camera);

    if (forceDrawPlane) {
      const plane = this.getDrawingPlane(store.drawPlane, store.drawOffset);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(plane, hit)) {
        const p: Vec3 = [hit.x, hit.y, hit.z];
        // B2: Pass drawPlane so grid snap modifies only the two in-plane axes.
        return resolveSnapPoint(p, null, store.snapMode === 'grid' ? 'grid' : 'none', ws.gridStep, store.drawPlane);
      }
      return null;
    }

    const hits = this.raycaster.intersectObjects(pickableMeshes, false);
    if (hits.length > 0) {
      const h = hits[0];
      const p: Vec3 = [h.point.x, h.point.y, h.point.z];
      return resolveSnapPoint(p, h.object as THREE.Mesh, store.snapMode, ws.gridStep);
    }

    const groundHit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, groundHit)) {
      const p: Vec3 = [clamp(groundHit.x, -14, 14), 0, clamp(groundHit.z, -14, 14)];
      return resolveSnapPoint(p, null, store.snapMode === 'none' ? 'none' : 'grid', ws.gridStep);
    }
    return null;
  }

  raycastPlane(ndc: THREE.Vector2, camera: THREE.Camera, plane: THREE.Plane): Vec3 | null {
    this.raycaster.setFromCamera(ndc, camera);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, hit)) {
      return [hit.x, hit.y, hit.z];
    }
    return null;
  }

  pickObjectId(
    ndc: THREE.Vector2,
    camera: THREE.Camera,
    pickableMeshes: THREE.Mesh[],
  ): string | null {
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObjects(pickableMeshes, false);
    if (hits.length > 0) {
      return (hits[0].object.userData?.objectId as string) ?? null;
    }
    return null;
  }

  pickSubElement<T>(
    ndc: THREE.Vector2,
    camera: THREE.Camera,
    markers: THREE.Mesh[],
  ): T | null {
    if (markers.length === 0) return null;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObjects(markers, false);
    if (hits.length > 0) {
      return (hits[0].object.userData?.subElement as T) ?? null;
    }
    return null;
  }
}
