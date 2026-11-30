import * as THREE from "three";

/**
 * Wafer outlines (mm): a circle with a notch (200/300 mm) or a primary flat
 * (150 mm), with the orientation mark at −y in shape space. Extruded along
 * +z and then laid flat, −y becomes −z on the wafer.
 */
export interface OutlineSpec {
  R: number;
  mark: "notch" | "flat";
  /** Flat chord length. */
  flatLength?: number;
  /** Notch depth (SEMI: 1 mm, 90° included angle). */
  notchDepth?: number;
}

export function outlinePoints(o: OutlineSpec, segments = 180): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const { R } = o;
  if (o.mark === "flat") {
    const half = (o.flatLength ?? 57.5) / 2;
    const a = Math.asin(half / R); // half-angle of the flat seen from the centre
    const start = -Math.PI / 2 + a;
    const end = -Math.PI / 2 - a + Math.PI * 2;
    for (let i = 0; i <= segments; i++) {
      const t = start + ((end - start) * i) / segments;
      pts.push(new THREE.Vector2(R * Math.cos(t), R * Math.sin(t)));
    }
    return pts; // the closing segment is the flat
  }
  const depth = o.notchDepth ?? 1;
  const halfW = depth; // 90° V: half-width equals depth
  const a = Math.asin(halfW / R);
  const start = -Math.PI / 2 + a;
  const end = -Math.PI / 2 - a + Math.PI * 2;
  for (let i = 0; i <= segments; i++) {
    const t = start + ((end - start) * i) / segments;
    pts.push(new THREE.Vector2(R * Math.cos(t), R * Math.sin(t)));
  }
  pts.push(new THREE.Vector2(0, -R + depth));
  return pts;
}

/** Clip a closed polygon to the half-plane where dot(p, n) ≤ c (Sutherland–Hodgman). */
export function clipPolygon(poly: THREE.Vector2[], nx: number, ny: number, c: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  const inside = (p: THREE.Vector2) => p.x * nx + p.y * ny <= c;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ia = inside(a);
    const ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const da = a.x * nx + a.y * ny - c;
      const db = b.x * nx + b.y * ny - c;
      const t = da / (da - db);
      out.push(new THREE.Vector2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t));
    }
  }
  return out;
}

/** Clip a polygon to a convex polygon (both counter-clockwise). */
export function clipToConvex(poly: THREE.Vector2[], convex: THREE.Vector2[]): THREE.Vector2[] {
  let out = poly;
  for (let i = 0; i < convex.length && out.length; i++) {
    const a = convex[i];
    const b = convex[(i + 1) % convex.length];
    // Outward normal of edge a→b for a CCW polygon.
    const nx = b.y - a.y;
    const ny = -(b.x - a.x);
    out = clipPolygon(out, nx, ny, nx * a.x + ny * a.y);
  }
  return out;
}

/** Extrude an outline into a slab lying flat: thickness along +y from y0, the shape's −y becoming −z. */
export function flatSlab(points: THREE.Vector2[], y0: number, thickness: number, bevel = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape(points);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(thickness - 2 * bevel, thickness * 0.1),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 1,
  });
  // Shape XY → wafer XZ without mirroring: rotating +90° about x sends shape y to z (so −y → −z)
  // and the extrusion to −y; then lift it so it spans y0 … y0 + thickness.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, y0 + thickness - bevel, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Extrude an outline along +x (for an ingot lying along x), from x0 for `length`; shape y → world y, shape x → world z. */
export function alongX(points: THREE.Vector2[], x0: number, length: number, centre: [number, number] = [0, 0]): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(points), { depth: length, bevelEnabled: false, curveSegments: 1 });
  geo.rotateY(Math.PI / 2); // extrusion +z → +x; shape x → −z
  geo.translate(x0, centre[0], centre[1]);
  geo.computeVertexNormals();
  return geo;
}
