import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const manifestPath = path.join(rootDir, "release-manifest.json");
const outPath = path.join(rootDir, "src", "shared", "generatedBuildInfo.ts");

function isValidUuid(val) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(val || "").trim()
  );
}

function deterministicUuidFromSeed(seed) {
  const bytes = crypto.createHash("sha256").update(String(seed)).digest().subarray(0, 16);
  // Format as RFC-4122 UUID v4 layout
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const expectedVersion = `${rawManifest.major}.${rawManifest.minor}.${rawManifest.patch}`;
if (rawManifest.version !== expectedVersion) {
  throw new Error(
    `[generate-build-meta] Version mismatch in release-manifest.json: version="${rawManifest.version}" vs "${expectedVersion}"`
  );
}

const isProductionDeploy =
  process.env.VERCEL_ENV === "production" ||
  process.env.ADI_GENERATE_BUILD_META === "1";

const explicitBuildNum = Number(process.env.ADI_BUILD_NUMBER);
const explicitReleaseId = process.env.ADI_RELEASE_ID;

let buildNumber = Number(rawManifest.buildNumber);
if (Number.isInteger(explicitBuildNum) && explicitBuildNum > 0) {
  buildNumber = explicitBuildNum;
} else if (isProductionDeploy) {
  // Monotonic production build number strictly >= manifest buildNumber
  const epochRef = Date.parse("2026-12-16T00:00:00.000Z");
  const secondsOffset = Math.max(1, Math.floor((Date.now() - epochRef) / 1000));
  buildNumber = Number(rawManifest.buildNumber) + secondsOffset;
}

let releaseId = rawManifest.releaseId;
if (isValidUuid(explicitReleaseId)) {
  releaseId = explicitReleaseId.trim();
} else if (isProductionDeploy) {
  const deploymentSeed = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA;
  releaseId = deploymentSeed
    ? deterministicUuidFromSeed(`${rawManifest.version}:${buildNumber}:${deploymentSeed}`)
    : crypto.randomUUID();
}

if (!isValidUuid(releaseId)) {
  releaseId = crypto.randomUUID();
}

const releaseDate =
  isProductionDeploy && !process.env.ADI_KEEP_RELEASE_DATE
    ? new Date().toISOString().slice(0, 10)
    : rawManifest.releaseDate;

const fullVersion = `${rawManifest.major}.${rawManifest.minor}.${rawManifest.patch}+${buildNumber}`;

const payload = {
  appName: rawManifest.appName,
  publisher: rawManifest.publisher,
  company: rawManifest.company,
  previousVersion: rawManifest.previousVersion,
  version: rawManifest.version,
  major: rawManifest.major,
  minor: rawManifest.minor,
  patch: rawManifest.patch,
  buildNumber,
  fullVersion,
  releaseId,
  releaseChannel: rawManifest.releaseChannel || "Stable",
  releaseDate,
  generatedAt: new Date().toISOString(),
};

const tsSource = `// Auto-generated from release-manifest.json by scripts/generate-build-meta.mjs.
// Do not edit manually; use \`npm run release:prepare\` or \`node scripts/release-version.mjs\`.

export const GENERATED_BUILD_INFO = ${JSON.stringify(payload, null, 2)} as const;

export const GENERATED_RELEASE_CHANGELOG = ${JSON.stringify(rawManifest.changelog || [], null, 2)} as const;
`;

fs.writeFileSync(outPath, tsSource, "utf8");
console.log(
  `[generate-build-meta] Synced ${payload.appName} v${payload.fullVersion} (${payload.releaseChannel}, releaseId=${payload.releaseId})`
);
