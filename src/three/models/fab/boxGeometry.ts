import * as THREE from "three";

/**
 * One BufferGeometry from many axis-aligned boxes, given as a flat list
 * [x0, x1, y0, y1, z0, z1, …]. Used for heightfield-like models (process
 * cross-sections) where thousands of boxes must render as one mesh.
 */
export function mergedBoxes(boxes: ArrayLike<number>, offset: [number, number, number] = [0, 0, 0]): THREE.BufferGeometry {
  const n = Math.floor(boxes.length / 6);
  const pos = new Float32Array(n * 36 * 3);
  const nor = new Float32Array(n * 36 * 3);
  let v = 0;
  const quad = (a: number[], b: number[], c: number[], d: number[], nx: number, ny: number, nz: number) => {
    for (const p of [a, b, c, a, c, d]) {
      pos[v * 3] = p[0];
      pos[v * 3 + 1] = p[1];
      pos[v * 3 + 2] = p[2];
      nor[v * 3] = nx;
      nor[v * 3 + 1] = ny;
      nor[v * 3 + 2] = nz;
      v++;
    }
  };
  for (let k = 0; k < n; k++) {
    const x0 = boxes[k * 6] + offset[0], x1 = boxes[k * 6 + 1] + offset[0];
    const y0 = boxes[k * 6 + 2] + offset[1], y1 = boxes[k * 6 + 3] + offset[1];
    const z0 = boxes[k * 6 + 4] + offset[2], z1 = boxes[k * 6 + 5] + offset[2];
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], 0, 1, 0); // top
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0); // bottom
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1); // +z
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], 0, 0, -1); // −z
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], 1, 0, 0); // +x
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], -1, 0, 0); // −x
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}
