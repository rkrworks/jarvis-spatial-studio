import * as THREE from 'three';

/**
 * Lightweight Fresnel holographic ShaderMaterial tuned for Intel Iris Xe:
 * zero post-processing bloom needed, crisp luminous rim + restrained scan pulse.
 */
export function createHologramMaterial(colorHex: string, opacity = 0.28, selected = false): THREE.ShaderMaterial {
  const col = new THREE.Color(colorHex);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: col },
      uOpacity: { value: opacity },
      uSelected: { value: selected ? 1.0 : 0.0 },
      uTime: { value: 0 },
      uScanEnabled: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uSelected;
      uniform float uTime;
      uniform float uScanEnabled;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying vec3 vWorldPos;

      void main() {
        float ndotv = abs(dot(normalize(vNormalWorld), normalize(vViewDir)));
        float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), 2.1);

        // Subtle precision scanline band
        float scan = uScanEnabled > 0.5
          ? 0.06 * smoothstep(0.92, 1.0, sin(vWorldPos.y * 14.0 - uTime * 2.2))
          : 0.0;

        vec3 baseTint = mix(uColor * 0.72, vec3(0.92, 0.98, 1.0), fresnel * 0.5 + uSelected * 0.14);
        float alpha = clamp(uOpacity * 0.52 + fresnel * (0.48 + uSelected * 0.22) + scan, 0.06, 0.88);
        gl_FragColor = vec4(baseTint, alpha);
      }
    `,
  });
}

/** Smooth radially-fading engineering floor grid (single draw call!). */
export function createSpatialGridMesh(size = 24): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMajorColor: { value: new THREE.Color('#22d3ee') },
      uMinorColor: { value: new THREE.Color('#3b6fa5') },
      uRadius: { value: size * 0.48 },
      uTime: { value: 0 },
      uScanEnabled: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uMajorColor;
      uniform vec3 uMinorColor;
      uniform float uRadius;
      uniform float uTime;
      uniform float uScanEnabled;
      varying vec3 vWorldPos;

      float gridLine(vec2 p, float scale, float thickness) {
        vec2 g = abs(fract(p / scale - 0.5) - 0.5) / (fwidth(p / scale) * thickness);
        float line = min(g.x, g.y);
        return 1.0 - min(line, 1.0);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float dist = length(p);
        float fade = 1.0 - smoothstep(uRadius * 0.42, uRadius, dist);
        if (fade <= 0.004) discard;

        float minor = gridLine(p, 0.25, 1.0) * 0.14;
        float major = gridLine(p, 1.0, 1.15) * 0.34;

        // Faint sweeping radial pulse from origin
        float pulse = uScanEnabled > 0.5
          ? smoothstep(0.18, 0.0, abs(dist - mod(uTime * 1.4, uRadius * 1.2))) * 0.16
          : 0.0;

        vec3 col = mix(uMinorColor, uMajorColor, clamp(major * 2.2 + pulse * 3.0, 0.0, 1.0));
        float alpha = (minor + major + pulse * (minor + major + 0.15)) * fade;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.58));
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = -0.001;
  mesh.renderOrder = -1;
  mesh.name = 'spatial_grid';
  return mesh;
}

/** Soft circular dot texture so ambient dust particles never render as sharp squares. */
function createSoftDotTexture(): THREE.CanvasTexture {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(224, 242, 254, 1)');
    grad.addColorStop(0.35, 'rgba(56, 189, 248, 0.65)');
    grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Restrained particle dust field (~140 soft dots — negligible GPU cost on Iris Xe). */
export function createAmbientParticles(count = 140): THREE.Points {
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 2.4 + Math.random() * 8.5;
    const theta = Math.random() * Math.PI * 2;
    positions[i * 3] = Math.cos(theta) * r;
    positions[i * 3 + 1] = 0.25 + Math.random() * 4.2;
    positions[i * 3 + 2] = Math.sin(theta) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0x7dd3fc,
    map: createSoftDotTexture(),
    size: 0.09,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
  });
  const pts = new THREE.Points(geo, mat);
  pts.name = 'ambient_particles';
  return pts;
}

/** Crisp axis-aligned coordinate axes (restrained colors). */
export function createPrecisionAxes(length = 4.2): THREE.Group {
  const group = new THREE.Group();
  group.name = 'precision_axes';
  const makeAxis = (to: THREE.Vector3, color: number, opacity: number) => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.002, 0), to]);
    const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    return new THREE.Line(g, m);
  };
  group.add(makeAxis(new THREE.Vector3(length, 0.002, 0), 0xf87171, 0.65)); // X
  group.add(makeAxis(new THREE.Vector3(0, length * 0.65, 0), 0x34d399, 0.65)); // Y
  group.add(makeAxis(new THREE.Vector3(0, 0.002, length), 0x60a5fa, 0.72)); // Z
  return group;
}
