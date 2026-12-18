import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    projects: [
      { extends: true, test: { name: "app", environment: "happy-dom", include: ["src/**/*.test.{ts,tsx}"] } },
      {
        extends: true,
        test: {
          name: "electron",
          environment: "node",
          include: ["electron/**/*.test.ts"],
          env: { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["{src,electron}/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "src/main.tsx", "src/pet.tsx", "electron/{main,preload,pet-window,test-home}.ts", "src/tolemak-bar/**"],
      reporter: ["text", "cobertura"],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
