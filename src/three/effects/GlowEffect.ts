import * as THREE from "three";

/**
 * Glow: an additive fresnel shell drawn over a selected component's meshes.
 * With `throughSurfaces` it ignores depth, so a selected part stays visible
 * behind others (used in X-ray mode).
 */

const vertexShader = /* glsl */ `
  #include <common>
  #include <clipping_planes_pars_vertex>
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <begin_vertex>
    vec4 mvPosition = vec4(transformed, 1.0);
    vec3 objectNormal = normal;
    #ifdef USE_INSTANCING
      mvPosition = instanceMatrix * mvPosition;
      objectNormal = mat3(instanceMatrix) * objectNormal;
    #endif
    mvPosition = modelViewMatrix * mvPosition;
    vNormal = normalize(normalMatrix * objectNormal);
    vView = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <clipping_planes_fragment>
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    float rim = pow(1.0 - facing, 1.6);
    gl_FragColor = vec4(uColor * uIntensity, clamp(0.04 + rim * 0.75, 0.0, 1.0) * uIntensity);
    #include <colorspace_fragment>
  }
`;

export function createGlowMaterial(opts: { color?: THREE.ColorRepresentation; intensity?: number; throughSurfaces?: boolean } = {}) {
  return new THREE.ShaderMaterial({
    name: "glow",
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? 0x2dd4bf) },
      uIntensity: { value: opts.intensity ?? 1 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    depthTest: !opts.throughSurfaces,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    clipping: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Name used for glow overlay meshes so pickers and systems can skip them. */
export const GLOW_OVERLAY = "__glow_overlay";

/** Create an overlay mesh sharing geometry (and instancing) with `mesh`. */
export function createGlowOverlay(mesh: THREE.Mesh, material: THREE.ShaderMaterial): THREE.Mesh {
  let overlay: THREE.Mesh;
  if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
    const src = mesh as THREE.InstancedMesh;
    const inst = new THREE.InstancedMesh(src.geometry, material, src.count);
    inst.instanceMatrix = src.instanceMatrix;
    overlay = inst;
  } else {
    overlay = new THREE.Mesh(mesh.geometry, material);
  }
  overlay.name = GLOW_OVERLAY;
  overlay.userData.isOverlay = true;
  overlay.renderOrder = 10;
  overlay.raycast = () => {};
  overlay.castShadow = false;
  overlay.receiveShadow = false;
  return overlay;
}
