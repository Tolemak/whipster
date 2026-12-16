import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "happy-dom",
    include: ["{src,electron}/**/*.test.{ts,tsx}"],
    coverage: {
      provider: "v8",
      include: ["{src,electron}/**/*.{ts,tsx}"],
      exclude: ["**/*.test.{ts,tsx}", "src/main.tsx", "src/pet.tsx", "electron/{main,preload,pet-window}.ts", "src/tolemak-bar/**"],
      reporter: ["text", "cobertura"],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
