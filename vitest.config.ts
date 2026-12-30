import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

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
          exclude: [...configDefaults.exclude, ...(process.platform === "win32" ? ["**/*.posix.test.ts"] : [])],
          env: {
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_COUNT: "3",
            GIT_CONFIG_KEY_0: "gc.auto",
            GIT_CONFIG_VALUE_0: "0",
            GIT_CONFIG_KEY_1: "maintenance.auto",
            GIT_CONFIG_VALUE_1: "false",
            GIT_CONFIG_KEY_2: "core.fsmonitor",
            GIT_CONFIG_VALUE_2: "false",
          },
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["{src,electron}/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "src/main.tsx", "src/cat.tsx", "electron/{main,preload,cat-window,test-demo,test-home,test-jobs}.ts", "src/tolemak-bar/**"],
      reporter: ["text", "cobertura"],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
