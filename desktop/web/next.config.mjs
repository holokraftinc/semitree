import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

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
  webpack(config) {
    config.resolve.alias["@"] = resolve(root, "src");
    return config;
  },
};

export default nextConfig;
