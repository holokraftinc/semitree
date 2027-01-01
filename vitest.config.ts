import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  // Use React's automatic JSX runtime so component render tests (e.g.
  // renderToStaticMarkup) don't need React in scope. Inert for non-JSX tests.
  esbuild: { jsx: "automatic" },
  test: {
    include: ["src/**/*.test.ts", "supabase/functions/**/*.test.ts", "grading-worker/src/**/*.test.ts"],
    environment: "node",
    // Content tests check the full article/newsletter/opportunities data, so run them with
    // the hidden sections switched on (see src/lib/features.ts).
    env: {
      NEXT_PUBLIC_INSIGHTS_ENABLED: "true",
      NEXT_PUBLIC_NEWSLETTER_ENABLED: "true",
      NEXT_PUBLIC_OPPORTUNITIES_ENABLED: "true",
    },
  },
});
