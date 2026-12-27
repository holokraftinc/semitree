import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

// A package's own folder. Next.js carries copies of other packages (React among them) in next/dist/compiled.
const FOLDER = /^.*[\\/]node_modules[\\/](?:next[\\/]dist[\\/]compiled[\\/])?(?:@[^\\/]+[\\/])?[^\\/]+/;

/** Webpack plugin: writes the folders of the packages that end up in the pages to `file`, for their licence texts. */
export function listPackages(file) {
  return {
    apply(compiler) {
      const folders = new Set();
      compiler.hooks.compilation.tap("packages", (compilation) =>
        compilation.hooks.finishModules.tap("packages", (modules) => {
          for (const m of modules) {
            const folder = FOLDER.exec(m.resource ?? "")?.[0];
            if (folder) folders.add(folder);
          }
        }),
      );
      compiler.hooks.afterEmit.tap("packages", () => {
        mkdirSync(dirname(resolve(file)), { recursive: true });
        writeFileSync(resolve(file), JSON.stringify([...folders].sort()));
      });
    },
  };
}
