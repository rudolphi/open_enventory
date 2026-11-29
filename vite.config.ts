// Builds VectorMol 2 into dist/VecMol2: copy that folder into the lab journal, next to the old VecMol/.
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  define: { __FEEDBACK__: "false" }, // a flag some of Octet's modules read
  server: { port: 1430, strictPort: true },
  preview: { port: 1431, strictPort: true },
  // The NMR tables are fetched only for NMR prediction, which this editor never runs, so they are not copied (octet/src/nmr.ts).
  build: { outDir: "dist/VecMol2", emptyOutDir: true, target: "es2022", assetsInlineLimit: 0 },
});
