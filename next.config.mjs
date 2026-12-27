import { listPackages } from "./scripts/legal/list-packages.mjs";
import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Static export: emits a self-contained `out/` of HTML/CSS/JS that can be
  // hosted on any static host (Cloudflare Pages, Netlify, GoDaddy, S3, …).
  // Every Semitree route is static, so no server is required.
  output: "export",
  // Emit /path/index.html so clean URLs work on plain static file servers.
  trailingSlash: true,
  // No next/image is used; keep this so export never needs an image server.
  images: { unoptimized: true },
  // Security review 2026-12-14: never publish browser source maps (this is Next's default; stated so it can't be
  // switched on by accident). scripts/security/scan-build.mjs fails the deploy if a .map file appears in out/.
  productionBrowserSourceMaps: false,
  webpack(config, { isServer, dev }) {
    // Which packages the pages contain, for their licence texts (scripts/legal/write-notices.mjs).
    if (!isServer && !dev) config.plugins.push(listPackages(".next/packages.json"));
    // Keep the build machine's paths out of the PDF text library's bundle (see the loader).
    config.module.rules.push({
      test: /[\\/]node_modules[\\/]pdfjs-dist[\\/]build[\\/][^\\/]+\.mjs$/,
      use: [{ loader: fileURLToPath(new URL("./scripts/webpack/pdfjs-import-meta-loader.cjs", import.meta.url)) }],
    });
    return config;
  },
};

export default nextConfig;
