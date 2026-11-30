import * as THREE from "three";

/**
 * Geometry helpers for procedural models. All sizes are in model units.
 * Shapes are centred on their own origin so meshes can be positioned and
 * scaled predictably.
 */

/** Axis-aligned box from min/max corners (model units). Returns geometry centred at origin + the centre. */
export function boxFromBounds(
  min: THREE.Vector3Tuple,
  max: THREE.Vector3Tuple,
): { geometry: THREE.BoxGeometry; center: THREE.Vector3Tuple } {
  const size: THREE.Vector3Tuple = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  if (size.some((s) => s <= 0)) throw new Error(`Invalid box bounds ${min} → ${max}`);
  const center: THREE.Vector3Tuple = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  return { geometry: new THREE.BoxGeometry(...size), center };
}

/** Rounded box via a bevelled extrusion of a rounded rectangle (XZ footprint, Y height). */
export function roundedSlab(width: number, depth: number, height: number, radius: number): THREE.BufferGeometry {
  const r = Math.min(radius, width / 2 - 1e-6, depth / 2 - 1e-6);
  const shape = new THREE.Shape();
  const w = width / 2, d = depth / 2;
  shape.moveTo(-w + r, -d);
  shape.lineTo(w - r, -d);
  shape.quadraticCurveTo(w, -d, w, -d + r);
  shape.lineTo(w, d - r);
  shape.quadraticCurveTo(w, d, w - r, d);
  shape.lineTo(-w + r, d);
  shape.quadraticCurveTo(-w, d, -w, d - r);
  shape.lineTo(-w, -d + r);
  shape.quadraticCurveTo(-w, -d, -w + r, -d);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 6 });
  // Extrusion runs along +Z; rotate so it runs along +Y, then centre.
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -height / 2, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Rectangular frame (ring) in XZ with a given wall width, centred at origin. */
export function frameBoxes(
  outerW: number,
  outerD: number,
  wall: number,
  height: number,
): Array<{ geometry: THREE.BoxGeometry; center: THREE.Vector3Tuple }> {
  const w = outerW / 2, d = outerD / 2;
  return [
    boxFromBounds([-w, -height / 2, -d], [w, height / 2, -d + wall]),
    boxFromBounds([-w, -height / 2, d - wall], [w, height / 2, d]),
    boxFromBounds([-w, -height / 2, -d + wall], [-w + wall, height / 2, d - wall]),
    boxFromBounds([w - wall, -height / 2, -d + wall], [w, height / 2, d - wall]),
  ];
}

/** Regular grid of points in XZ, centred at origin, optionally depopulating a central square. */
export function gridPoints(
  count: number,
  pitch: number,
  y: number,
  depopulateCenter = 0,
): THREE.Vector3Tuple[] {
  const out: THREE.Vector3Tuple[] = [];
  const half = (count - 1) / 2;
  const dep = depopulateCenter / 2;
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < count; j++) {
      const ci = i - half, cj = j - half;
      if (depopulateCenter > 0 && Math.abs(ci) < dep && Math.abs(cj) < dep) continue;
      out.push([ci * pitch, y, cj * pitch]);
    }
  }
  return out;
}

/** Hexagonal (faceted epitaxy) prism extruded along X. Cross-section in the YZ plane, centred at origin. */
export function hexPrismX(length: number, width: number, height: number, waist = 0.6): THREE.BufferGeometry {
  const w = width / 2, h = height / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-w * waist, -h);
  shape.lineTo(w * waist, -h);
  shape.lineTo(w, -h * 0.1);
  shape.lineTo(w * waist, h);
  shape.lineTo(-w * waist, h);
  shape.lineTo(-w, -h * 0.1);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  // Shape lies in XY with extrusion along Z. Map: shape X → Z, shape Y → Y, extrusion → X.
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

/** World-space bounding box of an object (respects instancing). */
export function worldBounds(object: THREE.Object3D, target = new THREE.Box3()): THREE.Box3 {
  object.updateWorldMatrix(true, true);
  return target.setFromObject(object, true);
}
