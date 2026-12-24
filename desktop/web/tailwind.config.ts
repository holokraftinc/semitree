import { join } from "node:path";
import type { Config } from "tailwindcss";
import site from "../../tailwind.config";

/** The website's design tokens, with the class names used by the shared Chip Lab code and by the app's own frame. */
const root = join(__dirname, "../..");
const config: Config = {
  ...site,
  content: ["src/components", "src/features/chip-lab", "src/app/chip-lab", "desktop/web/app", "desktop/web/components"].map((d) => `${root}/${d}/**/*.{ts,tsx}`),
};
export default config;
