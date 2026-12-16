import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const rootDir = process.cwd();
const manifestPath = path.join(rootDir, "release-manifest.json");
const packageJsonPath = path.join(rootDir, "package.json");

function parseArgValues(name) {
  const out = [];
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith(`--${name}=`)) {
      out.push(arg.slice(name.length + 3).trim());
    }
  }
  return out;
}

function getArg(name) {
  const vals = parseArgValues(name);
  return vals.length > 0 ? vals[vals.length - 1] : undefined;
}

const bump = (getArg("bump") || "build").toLowerCase();
if (!["patch", "minor", "major", "build"].includes(bump)) {
  throw new Error(`Invalid --bump="${bump}". Expected one of: patch, minor, major, build.`);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

const oldVersion = `${manifest.major}.${manifest.minor}.${manifest.patch}`;
let major = Number(manifest.major);
let minor = Number(manifest.minor);
let patch = Number(manifest.patch);

if (bump === "patch") {
  patch += 1;
} else if (bump === "minor") {
  minor += 1;
  patch = 0;
} else if (bump === "major") {
  major += 1;
  minor = 0;
  patch = 0;
}

const newVersion = `${major}.${minor}.${patch}`;
const nextBuildNumber = Number(manifest.buildNumber) + 1;
const nextReleaseId = crypto.randomUUID();
const releaseDate = getArg("date") || new Date().toISOString().slice(0, 10);
const releaseChannel = getArg("channel") || manifest.releaseChannel || "Stable";

const features = parseArgValues("feature").filter(Boolean);
const improvements = parseArgValues("improvement").filter(Boolean);
const bugFixes = parseArgValues("fix").filter(Boolean);
const securityUpdates = parseArgValues("security").filter(Boolean);
const performanceImprovements = parseArgValues("perf").filter(Boolean);

const hasCategories =
  features.length > 0 ||
  improvements.length > 0 ||
  bugFixes.length > 0 ||
  securityUpdates.length > 0 ||
  performanceImprovements.length > 0;

const defaultLabel =
  bump === "major"
    ? "Major release"
    : bump === "minor"
    ? "Feature release"
    : bump === "patch"
    ? "Patch release"
    : "Production build";

const label = getArg("label") || defaultLabel;

manifest.previousVersion = bump === "build" ? manifest.previousVersion : oldVersion;
manifest.version = newVersion;
manifest.major = major;
manifest.minor = minor;
manifest.patch = patch;
manifest.buildNumber = nextBuildNumber;
manifest.fullVersion = `${newVersion}+${nextBuildNumber}`;
manifest.releaseId = nextReleaseId;
manifest.releaseChannel = releaseChannel;
manifest.releaseDate = releaseDate;

const existingChangelog = Array.isArray(manifest.changelog)
  ? manifest.changelog.map((item) => {
      const copy = { ...item };
      delete copy.isCurrent;
      if (copy.version === oldVersion && copy.label === "Current release") {
        copy.label = "Previous release";
      }
      return copy;
    })
  : [];

if (bump === "build" && existingChangelog[0]?.version === newVersion) {
  existingChangelog[0] = {
    ...existingChangelog[0],
    releaseChannel,
    releaseDate,
    isCurrent: true,
    ...(hasCategories
      ? {
          categories: {
            ...(features.length ? { features } : {}),
            ...(improvements.length ? { improvements } : {}),
            ...(bugFixes.length ? { bugFixes } : {}),
            ...(securityUpdates.length ? { securityUpdates } : {}),
            ...(performanceImprovements.length ? { performanceImprovements } : {}),
          },
        }
      : {}),
  };
  manifest.changelog = existingChangelog;
} else {
  const newEntry = {
    version: newVersion,
    label,
    releaseChannel,
    releaseDate,
    isCurrent: true,
    ...(hasCategories
      ? {
          categories: {
            ...(features.length ? { features } : {}),
            ...(improvements.length ? { improvements } : {}),
            ...(bugFixes.length ? { bugFixes } : {}),
            ...(securityUpdates.length ? { securityUpdates } : {}),
            ...(performanceImprovements.length ? { performanceImprovements } : {}),
          },
        }
      : {}),
  };
  manifest.changelog = [newEntry, ...existingChangelog];
}

pkg.version = newVersion;

fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
fs.writeFileSync(packageJsonPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");

execFileSync(process.execPath, [path.join(rootDir, "scripts", "generate-build-meta.mjs")], {
  stdio: "inherit",
});

console.log(`[release-version] Updated release to ${manifest.fullVersion} (${nextReleaseId})`);
