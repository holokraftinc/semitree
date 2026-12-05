import { afterEach, describe, expect, it } from "vitest";
import {
  configureLoaders,
  DEFAULT_LOADER_CONFIG,
  disposeLoaders,
  getGLTFLoader,
  getKTX2Loader,
  isKtx2,
  loaderConfig,
  supportedCompression,
} from "../loaders";

afterEach(() => {
  configureLoaders(DEFAULT_LOADER_CONFIG);
  disposeLoaders();
});

describe("model loaders", () => {
  it("shares one GLTF loader with Draco and Meshopt decoders", () => {
    const a = getGLTFLoader();
    expect(getGLTFLoader()).toBe(a);
    const internals = a as unknown as { dracoLoader: { decoderPaths: { wasm: string } } | null; meshoptDecoder: unknown };
    expect(internals.dracoLoader?.decoderPaths.wasm).toBe("/three/decoders/draco/draco_decoder.wasm");
    expect(internals.meshoptDecoder).toBeTruthy();
  });

  it("waits for a renderer before enabling KTX2 textures", () => {
    expect(getKTX2Loader()).toBeNull();
    expect(supportedCompression()).toEqual({ meshopt: true, draco: true, ktx2: false });
  });

  it("can point the decoders elsewhere", () => {
    configureLoaders({ dracoPath: "/cdn/draco/" });
    expect(loaderConfig().dracoPath).toBe("/cdn/draco/");
    const l = getGLTFLoader() as unknown as { dracoLoader: { decoderPaths: { wasm: string } } };
    expect(l.dracoLoader.decoderPaths.wasm).toBe("/cdn/draco/draco_decoder.wasm");
  });

  it("recognises KTX2 texture URLs", () => {
    expect(isKtx2("/t/die.ktx2")).toBe(true);
    expect(isKtx2("/t/die.KTX2?v=2")).toBe(true);
    expect(isKtx2("/t/die.png")).toBe(false);
  });
});
