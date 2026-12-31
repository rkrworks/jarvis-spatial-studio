import * as THREE from 'three';

/**
 * Calm matte CAD studio materials & environment (Phase 2).
 * Replaces sci-fi neon Fresnel glows, ambient particles, scan lines, and pulsing grids.
 */

export const CAD_COLORS = {
  light: {
    viewportBg: '#D9DDE1',
    gridMajor: 0x9aa5b1,
    gridMinor: 0xc2c9d0,
    defaultBody: '#B8C2CC',
    edgeDefault: '#2E3A46',
    edgeSelected: '#1668C5',
    edgeHover: '#E08A00',
    selectionTint: '#1668C5',
    hoverTint: '#E08A00',
  },
  dark: {
    viewportBg: '#2C323B',
    gridMajor: 0x4c5664,
    gridMinor: 0x39414c,
    defaultBody: '#8A96A3',
    edgeDefault: '#181C22',
    edgeSelected: '#4A90E2',
    edgeHover: '#E09A2B',
    selectionTint: '#4A90E2',
    hoverTint: '#E09A2B',
  },
} as const;

export function createCadBodyMaterial(
  colorHex: string,
  opacity = 1,
  clippingPlanes: THREE.Plane[] = [],
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex || '#B8C2CC'),
    roughness: 0.48,
    metalness: 0.14,
    transparent: opacity < 0.99,
    opacity,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    clippingPlanes,
    clipShadows: true,
  });
}

export function createCadGrid(size = 12, divisions = 24, theme: 'light' | 'dark' = 'light'): THREE.GridHelper {
  const c = CAD_COLORS[theme];
  const grid = new THREE.GridHelper(size, divisions, c.gridMajor, c.gridMinor);
  grid.position.y = -0.001;
  grid.name = 'cad_floor_grid';
  return grid;
}

export function createCadAxes(length = 4.0): THREE.Group {
  const group = new THREE.Group();
  group.name = 'cad_axes';
  const makeAxis = (to: THREE.Vector3, color: number) => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.002, 0), to]);
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.78 });
    return new THREE.Line(g, m);
  };
  group.add(makeAxis(new THREE.Vector3(length, 0.002, 0), 0xc53030)); // X red
  group.add(makeAxis(new THREE.Vector3(0, length * 0.65, 0), 0x2f855a)); // Y green
  group.add(makeAxis(new THREE.Vector3(0, 0.002, length), 0x1668c5)); // Z blue
  return group;
}

export function createSectionPlaneIndicator(): THREE.Group {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(8, 8);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x1668c5,
    transparent: true,
    opacity: 0.08,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const border = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-4, -4, 0),
      new THREE.Vector3(4, -4, 0),
      new THREE.Vector3(4, 4, 0),
      new THREE.Vector3(-4, 4, 0),
    ]),
    new THREE.LineBasicMaterial({ color: 0x1668c5, transparent: true, opacity: 0.65 }),
  );
  group.add(mesh);
  group.add(border);
  group.visible = false;
  return group;
}
