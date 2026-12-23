import { build } from "vite";

// npm consumers do not inherit the workspace patches for Readability and domutils.
await build({
  configFile: false,
  publicDir: false,
  build: {
    outDir: "dist/esm/content",
    emptyOutDir: false,
    lib: {
      entry: "src/content/html-document.ts",
      formats: ["es"],
      fileName: () => "html-document.js",
    },
    target: "es2022",
    minify: false,
    sourcemap: true,
    license: { fileName: "html-document.licenses.md" },
  },
});
