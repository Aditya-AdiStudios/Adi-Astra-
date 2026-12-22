import esbuild from "esbuild";
import fs from "fs";
import path from "path";

const outDir = path.resolve(process.cwd(), "dist-server");
const outfile = path.join(outDir, "server.mjs");

fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.resolve(process.cwd(), "server.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  sourcemap: false,
  logLevel: "info",
});

const stat = fs.statSync(outfile);
console.log(`[build-server] Bundled server.ts -> dist-server/server.mjs (${Math.round(stat.size / 1024)} KB)`);
