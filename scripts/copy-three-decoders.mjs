/**
 * Copy the Draco and Basis (KTX2) decoders that ship with three.js into
 * public/three/decoders/, so GLB files compressed with Draco geometry or KTX2
 * textures can be decoded in the browser. Runs before `dev` and `build`.
 * The copies are generated (gitignored) and always match the installed three.
 */
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const libs = resolve("node_modules/three/examples/jsm/libs");
const out = resolve("public/three/decoders");
const files = [
  ["draco/gltf/draco_decoder.wasm", "draco/draco_decoder.wasm"],
  ["draco/gltf/draco_wasm_wrapper.js", "draco/draco_wasm_wrapper.js"],
  ["draco/gltf/draco_decoder.js", "draco/draco_decoder.js"],
  ["basis/basis_transcoder.wasm", "basis/basis_transcoder.wasm"],
  ["basis/basis_transcoder.js", "basis/basis_transcoder.js"],
];
for (const [from, to] of files) {
  const src = resolve(libs, from);
  if (!existsSync(src)) {
    console.error(`[decoders] missing ${src}; is three installed?`);
    process.exit(1);
  }
  const dest = resolve(out, to);
  mkdirSync(resolve(dest, ".."), { recursive: true });
  copyFileSync(src, dest);
}
console.log(`[decoders] copied ${files.length} files to public/three/decoders`);
