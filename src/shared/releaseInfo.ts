import {
  GENERATED_BUILD_INFO,
  GENERATED_RELEASE_CHANGELOG,
} from "./generatedBuildInfo.js";

export type ReleaseChannel = "Stable" | "Beta" | "Canary";

export interface ReleaseChangelogCategories {
  features?: readonly string[];
  improvements?: readonly string[];
  bugFixes?: readonly string[];
  securityUpdates?: readonly string[];
  performanceImprovements?: readonly string[];
}

export interface ReleaseChangelogEntry {
  version: string;
  label: string;
  releaseDate?: string;
  releaseChannel?: ReleaseChannel;
  isCurrent?: boolean;
  categories?: ReleaseChangelogCategories;
}

export interface SemVerParts {
  major: number;
  minor: number;
  patch: number;
  build?: number;
}

export interface ReleaseMetadata {
  appName: string;
  publisher: string;
  company: string;
  previousVersion: string;
  version: string;
  major: number;
  minor: number;
  patch: number;
  buildNumber: number;
  fullVersion: string;
  releaseId: string;
  releaseChannel: ReleaseChannel;
  releaseDate: string;
}

export interface PublicReleasePayload extends ReleaseMetadata {
  environment: "production" | "development";
}

export function parseSemVer(input: string): SemVerParts | null {
  const match = String(input || "")
    .trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)(?:\+(\d+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    ...(match[4] ? { build: Number(match[4]) } : {}),
  };
}

export function formatFullVersion(
  major: number,
  minor: number,
  patch: number,
  buildNumber: number
): string {
  return `${major}.${minor}.${patch}+${buildNumber}`;
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || "").trim()
  );
}

export const RELEASE_METADATA: ReleaseMetadata = {
  appName: GENERATED_BUILD_INFO.appName,
  publisher: GENERATED_BUILD_INFO.publisher,
  company: GENERATED_BUILD_INFO.company,
  previousVersion: GENERATED_BUILD_INFO.previousVersion,
  version: GENERATED_BUILD_INFO.version,
  major: GENERATED_BUILD_INFO.major,
  minor: GENERATED_BUILD_INFO.minor,
  patch: GENERATED_BUILD_INFO.patch,
  buildNumber: GENERATED_BUILD_INFO.buildNumber,
  fullVersion: formatFullVersion(
    GENERATED_BUILD_INFO.major,
    GENERATED_BUILD_INFO.minor,
    GENERATED_BUILD_INFO.patch,
    GENERATED_BUILD_INFO.buildNumber
  ),
  releaseId: GENERATED_BUILD_INFO.releaseId,
  releaseChannel: (GENERATED_BUILD_INFO.releaseChannel as ReleaseChannel) || "Stable",
  releaseDate: GENERATED_BUILD_INFO.releaseDate,
};

export const RELEASE_CHANGELOG: readonly ReleaseChangelogEntry[] =
  GENERATED_RELEASE_CHANGELOG as unknown as readonly ReleaseChangelogEntry[];

export function getPublicReleasePayload(
  environment: "production" | "development"
): PublicReleasePayload {
  return {
    ...RELEASE_METADATA,
    environment,
  };
}
