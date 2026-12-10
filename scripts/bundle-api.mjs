import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const rootDir = process.cwd();
const apiDir = path.join(rootDir, "api");

if (!fs.existsSync(apiDir)) {
  throw new Error(`Missing api directory at ${apiDir}`);
}

const entryPoints = fs
  .readdirSync(apiDir)
  .filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts") && !name.startsWith("_"))
  .sort()
  .map((name) => path.join(apiDir, name));

if (entryPoints.length === 0) {
  throw new Error(`No .ts serverless function files found in ${apiDir}`);
}

// Clean any stale compiled artifacts left in api/
for (const existing of fs.readdirSync(apiDir)) {
  if (existing.endsWith(".js") || existing.endsWith(".js.map")) {
    fs.unlinkSync(path.join(apiDir, existing));
  }
}

const isVercelBuild = Boolean(
  process.env.VERCEL === "1" ||
    process.env.VERCEL_BUILD === "1" ||
    process.env.VERCEL_ENV
);

const result = await build({
  entryPoints,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "external",
  sourcemap: false,
  allowOverwrite: isVercelBuild,
  banner: isVercelBuild ? { js: "// @ts-nocheck" } : undefined,
  outdir: apiDir,
  outExtension: { ".js": ".ts" },
  write: isVercelBuild,
  logLevel: "info",
});

if (isVercelBuild) {
  // Inside Vercel's ephemeral build container, each api/*.ts file has been bundled
  // in-place with all relative .ts imports resolved so @vercel/node still finds the
  // pre-detected api/*.ts entrypoints while avoiding .ts extension resolution issues.
  const builtFiles = fs.readdirSync(apiDir).filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts")).sort();
  console.log(`[bundle-api] Bundled ${builtFiles.length} Vercel serverless functions in-place into api/: ${builtFiles.join(", ")}`);
} else {
  const verifiedNames = entryPoints.map((p) => path.basename(p));
  console.log(
    `[bundle-api] Verified ${verifiedNames.length} serverless functions in api/ (${result.outputFiles?.length ?? 0} in-memory outputs): ${verifiedNames.join(", ")}`
  );
}
