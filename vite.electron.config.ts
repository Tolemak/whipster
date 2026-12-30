import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const preload = mode === "preload";
  return {
    publicDir: false,
    build: {
      outDir: "dist-electron",
      emptyOutDir: !preload,
      target: "node24",
      minify: false,
      lib: {
        entry: preload ? "electron/preload.ts" : "electron/entry.ts",
        formats: [preload ? "cjs" : "es"],
        fileName: () => (preload ? "preload.cjs" : "main.js"),
      },
      rolldownOptions: { external: ["electron", /^node:/u] },
    },
  };
});
