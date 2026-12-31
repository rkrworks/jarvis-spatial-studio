import * as THREE from 'three';
import type { PrimitiveKind, PrimitiveParams, Vec2, Vec3 } from '../types/spatial';
import { interpolateCatmullRom3D, smoothStroke3D } from './math';

export function regularPolygonProfile(sides: number, radius: number): Vec2[] {
  const n = Math.max(3, Math.round(sides));
  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

export function defaultParamsForKind(kind: PrimitiveKind): PrimitiveParams {
  switch (kind) {
    case 'box':
      return { width: 1.0, height: 1.0, depth: 1.0 };
    case 'sphere':
      return { radius: 0.55, segments: 28 };
    case 'cylinder':
      return { radiusTop: 0.45, radiusBottom: 0.45, height: 1.1, sides: 28 };
    case 'cone':
      return { radius: 0.5, height: 1.2, sides: 28 };
    case 'pyramid':
      return { radius: 0.65, height: 1.1, sides: 4 };
    case 'torus':
      return { radius: 0.55, tube: 0.18, segments: 28 };
    case 'plane':
      return { planeWidth: 2.0, planeDepth: 2.0 };
    case 'polygon':
      return { sides: 6, radius: 0.65, extrudeDepth: 0.12, profile: regularPolygonProfile(6, 0.65) };
    case 'extrusion':
      return {
        // B4: Centered around [0,0] so boundingMin.y sits cleanly at 0 when spawned via initialYForKind.
        profile: [
          [-0.6, -0.5],
          [0.6, -0.5],
          [0.6, 0.0],
          [0.05, 0.0],
          [0.05, 0.5],
          [-0.6, 0.5],
        ],
        extrudeDepth: 0.45,
        bevelEnabled: false,
      };
    case 'sketch':
      return {
        strokePoints: [
          [-0.6, 0.2, 0],
          [-0.2, 0.6, 0.2],
          [0.3, 0.3, -0.2],
          [0.7, 0.7, 0],
        ],
        strokeRadius: 0.035,
        closed: false,
        curveMode: 'curve',
      };
    case 'custom_mesh':
      return { positions: [], indices: [] };
    case 'group':
      return {};
  }
}

export function buildGeometry(kind: PrimitiveKind, params: PrimitiveParams): THREE.BufferGeometry {
  switch (kind) {
    case 'box': {
      const w = Math.max(0.02, params.width ?? 1);
      const h = Math.max(0.02, params.height ?? 1);
      const d = Math.max(0.02, params.depth ?? 1);
      return new THREE.BoxGeometry(w, h, d);
    }
    case 'sphere': {
      const r = Math.max(0.02, params.radius ?? 0.55);
      const seg = Math.max(8, Math.min(48, Math.round(params.segments ?? 28)));
      return new THREE.SphereGeometry(r, seg, Math.max(6, Math.round(seg * 0.75)));
    }
    case 'cylinder': {
      const rt = Math.max(0.0, params.radiusTop ?? params.radius ?? 0.45);
      const rb = Math.max(0.02, params.radiusBottom ?? params.radius ?? 0.45);
      const h = Math.max(0.02, params.height ?? 1.1);
      const sides = Math.max(6, Math.min(64, Math.round(params.sides ?? 28)));
      return new THREE.CylinderGeometry(rt, rb, h, sides);
    }
    case 'cone': {
      const r = Math.max(0.02, params.radius ?? 0.5);
      const h = Math.max(0.02, params.height ?? 1.2);
      const sides = Math.max(6, Math.min(64, Math.round(params.sides ?? 28)));
      return new THREE.ConeGeometry(r, h, sides);
    }
    case 'pyramid': {
      const r = Math.max(0.02, params.radius ?? 0.65);
      const h = Math.max(0.02, params.height ?? 1.1);
      const sides = Math.max(3, Math.min(12, Math.round(params.sides ?? 4)));
      const geo = new THREE.ConeGeometry(r, h, sides);
      if (sides === 4) {
        geo.rotateY(Math.PI / 4);
      }
      return geo;
    }
    case 'torus': {
      const r = Math.max(0.05, params.radius ?? 0.55);
      const tube = Math.max(0.01, Math.min(r * 0.85, params.tube ?? 0.18));
      const seg = Math.max(10, Math.min(64, Math.round(params.segments ?? 28)));
      const geo = new THREE.TorusGeometry(r, tube, 14, seg);
      geo.rotateX(Math.PI / 2);
      return geo;
    }
    case 'plane': {
      const w = Math.max(0.05, params.planeWidth ?? params.width ?? 2);
      const d = Math.max(0.05, params.planeDepth ?? params.depth ?? 2);
      const geo = new THREE.PlaneGeometry(w, d, 1, 1);
      geo.rotateX(-Math.PI / 2);
      return geo;
    }
    case 'polygon': {
      const profile =
        params.profile && params.profile.length >= 3
          ? params.profile
          : regularPolygonProfile(params.sides ?? 6, params.radius ?? 0.65);
      const depth = Math.max(0.02, params.extrudeDepth ?? 0.12);
      const geo = buildExtrudedGeometry(profile, depth, Boolean(params.bevelEnabled));
      geo.rotateX(-Math.PI / 2);
      return geo;
    }
    case 'extrusion': {
      const profile =
        params.profile && params.profile.length >= 3
          ? params.profile
          : defaultParamsForKind('extrusion').profile!;
      const depth = Math.max(0.02, params.extrudeDepth ?? 0.45);
      const geo = buildExtrudedGeometry(profile, depth, Boolean(params.bevelEnabled));
      if (params.drawPlane === 'xz') {
        geo.rotateX(-Math.PI / 2);
      } else if (params.drawPlane === 'yz') {
        geo.rotateY(Math.PI / 2);
      }
      return geo;
    }
    case 'sketch': {
      const rawPts = params.strokePoints ?? [];
      if (rawPts.length < 2) {
        return new THREE.SphereGeometry(0.04, 10, 8);
      }
      const radius = Math.max(0.008, params.strokeRadius ?? 0.03);
      const closed = Boolean(params.closed);
      let pts: Vec3[] = rawPts;
      if (params.curveMode === 'freehand' || params.curveMode === 'curve') {
        pts = smoothStroke3D(rawPts, 2, 0.4, closed);
        if (pts.length >= 3) {
          pts = interpolateCatmullRom3D(pts, 5, closed);
        }
      }
      const vectors = pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
      const curve = new THREE.CatmullRomCurve3(vectors, closed, 'catmullrom', params.curveMode === 'polyline' ? 0.01 : 0.45);
      const tubularSegments = Math.max(12, Math.min(240, vectors.length * (params.curveMode === 'polyline' ? 2 : 3)));
      return new THREE.TubeGeometry(curve, tubularSegments, radius, 8, closed);
    }
    case 'custom_mesh': {
      const geo = new THREE.BufferGeometry();
      const pos = params.positions ?? [];
      if (pos.length >= 9) {
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        if (params.indices && params.indices.length >= 3) {
          geo.setIndex(params.indices);
        }
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        return geo;
      }
      return new THREE.BoxGeometry(0.5, 0.5, 0.5);
    }
    case 'group':
      return new THREE.BufferGeometry();
  }
}

export function buildExtrudedGeometry(profile: ReadonlyArray<Vec2>, depth: number, bevelEnabled = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(profile[0][0], profile[0][1]);
  for (let i = 1; i < profile.length; i++) {
    shape.lineTo(profile[i][0], profile[i][1]);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled,
    bevelThickness: bevelEnabled ? Math.min(0.04, depth * 0.15) : 0,
    bevelSize: bevelEnabled ? Math.min(0.03, depth * 0.1) : 0,
    bevelSegments: bevelEnabled ? 2 : 1,
    curveSegments: 12,
  });
  // Center extrusion around Z=0 for clean transforms.
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  return geo;
}

/** Bake any BufferGeometry into serializable non-indexed positions/indices arrays. */
export function serializeBufferGeometry(geo: THREE.BufferGeometry): { positions: number[]; indices: number[] } {
  const posAttr = geo.getAttribute('position');
  if (!posAttr) return { positions: [], indices: [] };
  const positions = Array.from(posAttr.array);
  const idx = geo.getIndex();
  const indices = idx ? Array.from(idx.array) : [];
  return { positions, indices };
}

/** Convert a closed 3D sketch curve into a centered 2D profile on its dominant plane. */
export function strokeToProfile2D(
  points: ReadonlyArray<Vec3>,
  plane: 'xz' | 'xy' | 'yz',
): { profile: Vec2[]; center: Vec3 } {
  if (points.length < 3) return { profile: [], center: [0, 0, 0] };
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const p of points) {
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  cx /= points.length;
  cy /= points.length;
  cz /= points.length;

  const profile: Vec2[] = points.map((p) => {
    const dx = p[0] - cx;
    const dy = p[1] - cy;
    const dz = p[2] - cz;
    if (plane === 'xy') return [dx, dy];
    // B3: Three.js rotateY(+PI/2) maps (u, v, z) -> (z, v, -u), so u = -dz preserves +Z without mirroring.
    if (plane === 'yz') return [-dz, dy];
    return [dx, -dz];
  });
  return { profile, center: [cx, cy, cz] };
}

export function primitiveDisplayName(kind: PrimitiveKind): string {
  switch (kind) {
    case 'box': return 'Box';
    case 'sphere': return 'Sphere';
    case 'cylinder': return 'Cylinder';
    case 'cone': return 'Cone';
    case 'pyramid': return 'Pyramid';
    case 'torus': return 'Torus';
    case 'plane': return 'Plane';
    case 'polygon': return 'Polygon';
    case 'extrusion': return 'Extrusion';
    case 'sketch': return 'Sketch';
    case 'custom_mesh': return 'Mesh';
    case 'group': return 'Group';
  }
}

export function initialYForKind(kind: PrimitiveKind, params: PrimitiveParams): number {
  switch (kind) {
    case 'box': return (params.height ?? 1) * 0.5;
    case 'sphere': return params.radius ?? 0.55;
    case 'cylinder': return (params.height ?? 1.1) * 0.5;
    case 'cone': return (params.height ?? 1.2) * 0.5;
    case 'pyramid': return (params.height ?? 1.1) * 0.5;
    case 'torus': return params.tube ?? 0.18;
    case 'plane': return 0.005;
    case 'polygon': return (params.extrudeDepth ?? 0.12) * 0.5;
    case 'extrusion': {
      if (params.drawPlane === 'xz') {
        return (params.extrudeDepth ?? 0.45) * 0.5;
      }
      const profile = params.profile;
      if (profile && profile.length > 0) {
        let minY = Infinity;
        for (const p of profile) {
          if (p[1] < minY) minY = p[1];
        }
        if (Number.isFinite(minY)) return -minY;
      }
      return (params.extrudeDepth ?? 0.45) * 0.5;
    }
    case 'sketch': return 0;
    case 'custom_mesh': return 0.5;
    case 'group': return 0;
  }
}
