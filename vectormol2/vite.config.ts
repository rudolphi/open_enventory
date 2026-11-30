// Builds VectorMol 2 into dist/VecMol2: copy that folder into the lab journal, next to the old VecMol/.
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: { port: 1430, strictPort: true },
  preview: { port: 1431, strictPort: true },
  build: { outDir: "dist/VecMol2", emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
});
