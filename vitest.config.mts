import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    // "@/" spelled out as well: from Vite 8.4, tsconfigPaths applies the paths
    // only to files tsconfig's "include" matches, and its "**/*.ts" skips dot
    // folders, so app/.well-known/security.txt/route.ts stopped resolving "@/lib/…".
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    // Only this checkout's unit tests. A git worktree checked out inside the
    // repo (the desktop app puts them under NewSite/) brings its own __tests__,
    // e2e/ and node_modules, and the default glob ran all of them.
    include: ["__tests__/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "**/node_modules/**"],
  },
});
