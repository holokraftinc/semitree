import * as THREE from "three";

/**
 * X-ray material: a custom fresnel shader. Surfaces facing the viewer are
 * nearly clear and edges glow, so internal structure shows through while the
 * outline of every part stays readable. Supports instancing and clipping
 * planes (so X-ray and cutaway combine).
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
  uniform float uOpacity;
  uniform float uPower;
  uniform float uEdge;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <clipping_planes_fragment>
    float facing = abs(dot(normalize(vNormal), normalize(vView)));
    float rim = pow(1.0 - facing, uPower);
    float alpha = clamp(uOpacity * (0.18 + rim * uEdge), 0.0, 1.0);
    gl_FragColor = vec4(uColor * (0.55 + rim * 0.9), alpha);
    #include <colorspace_fragment>
  }
`;

export interface XRayOptions {
  color?: THREE.ColorRepresentation;
  opacity?: number;
  power?: number;
  edge?: number;
}

export function createXRayMaterial(opts: XRayOptions = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: "xray",
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? 0x7dd3fc) },
      uOpacity: { value: opts.opacity ?? 0.55 },
      uPower: { value: opts.power ?? 2.2 },
      uEdge: { value: opts.edge ?? 1.6 },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    clipping: true,
  });
}

/** Tint an X-ray material towards a base colour so parts stay distinguishable. */
export function xrayColorFor(base: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, Math.min(0.75, hsl.s + 0.25), 0.62);
}
