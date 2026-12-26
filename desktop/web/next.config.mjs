import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

/** Writes which packages the pages are made of to .next/packages.json, for their licence texts (desktop/build-web.mjs). */
const listPackages = {
  apply(compiler) {
    const folders = new Set();
    compiler.hooks.compilation.tap("packages", (compilation) =>
      compilation.hooks.finishModules.tap("packages", (modules) => {
        for (const m of modules) {
          const folder = /^.*[\\/]node_modules[\\/](@[^\\/]+[\\/])?[^\\/]+/.exec(m.resource ?? "")?.[0];
          if (folder) folders.add(folder);
        }
      }),
    );
    compiler.hooks.afterEmit.tap("packages", () => writeFileSync(resolve(here, ".next/packages.json"), JSON.stringify([...folders].sort())));
  },
};

/**
 * The Mac app's pages: the website's Chip Lab (../../src) in the app's own frame, exported as static files that Tauri
 * puts inside the app. Separate from the website's build, which doesn't know about this folder.
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  productionBrowserSourceMaps: false,
  outputFileTracingRoot: root,
  experimental: { externalDir: true },
  // Checked with the rest of the repository (npm run typecheck, npm run lint).
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  env: {
    NEXT_PUBLIC_CHIP_LAB_PLACE: "mac",
    // The pages reach no account, analytics or content service: signing in is on the app's native side (src-tauri/src/account).
    NEXT_PUBLIC_CHIP_LAB_ENABLED: "true",
    NEXT_PUBLIC_ACCOUNTS_ENABLED: "",
    NEXT_PUBLIC_CHIP_LAB_GIT_ENABLED: "",
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
  },
  webpack(config, { isServer }) {
    config.resolve.alias["@"] = resolve(root, "src");
    if (!isServer) config.plugins.push(listPackages);
    return config;
  },
};

export default nextConfig;
