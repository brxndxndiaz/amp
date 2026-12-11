import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

/**
 * The app bundle: app/main.ts and its Svelte components become public/app.js and
 * public/app.css, which public/index.html loads. public/ also holds files that are
 * not built here (pages, icons, the analysis worker), so it is never emptied.
 */
export default defineConfig({
  plugins: [svelte()],
  publicDir: false,
  // workers (the lounge's body builder) are their own bundles, next to the lounge chunk
  worker: { format: "es", rolldownOptions: { output: { entryFileNames: "lounge/[name]-[hash].js", chunkFileNames: "lounge/[name]-[hash].js" } } },
  build: {
    outDir: "public",
    emptyOutDir: false,
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      input: "app/main.ts",
      // One app.js, except the lounge (three.js, for listeners only), which loads when a listener opens it.
      output: { entryFileNames: "app.js", assetFileNames: "app.[ext]", chunkFileNames: "lounge/[name]-[hash].js" },
    },
  },
});
