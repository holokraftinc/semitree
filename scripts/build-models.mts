/**
 * Build GLB model assets from the procedural builders.
 *
 *   npm run models:build
 *
 * The FinFET is shipped as a GLB (public/three/models/finfet-v1.glb) so the
 * engine's GLB loading path is used for real. The builder in
 * src/three/models/transistor/finfet.build.ts stays the source of truth:
 * change it, re-run this script, commit both.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { build as buildFinfet } from "../src/three/models/transistor/finfet.build.ts";

// GLTFExporter uses FileReader for binary output; Node has Blob but no FileReader.
class NodeFileReader {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || "application/octet-stream"};base64,${Buffer.from(buf).toString("base64")}`;
      this.onloadend?.();
    });
  }
}
(globalThis as unknown as { FileReader: unknown }).FileReader ??= NodeFileReader;

async function exportGlb(name: string, object: import("three").Object3D) {
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(object, { binary: true, onlyVisible: false });
  const out = resolve(process.cwd(), "public/three/models", name);
  mkdirSync(dirname(out), { recursive: true });
  const buf = Buffer.from(result as ArrayBuffer);
  writeFileSync(out, buf);
  console.log(`wrote ${out} (${(buf.length / 1024).toFixed(1)} KB)`);
}

await exportGlb("finfet-v1.glb", buildFinfet());
