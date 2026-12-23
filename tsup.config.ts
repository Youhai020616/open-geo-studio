import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    "cli/index": "src/cli/index.ts",
    "server/node": "src/server/node.ts",
  },
  format: ["esm"],
  outDir: "dist",
  target: "node22",
  platform: "node",
  splitting: true,
  clean: false,
  // Preserve `node:` specifiers so Node 22 built-ins like `node:sqlite` are not rewritten to `sqlite`.
  removeNodeProtocol: false,
  external: ["node:sqlite"],
});
