import { EventEmitter } from "events";
import type {
  ThreeDExecutionLogItem,
  ThreeDJobState,
  ThreeDPreviewStageRef,
  ThreeDProgressivePreviewStage,
} from "./types.js";
import {
  THREE_D_MAX_PREVIEW_ENTRIES as MAX_PREVIEW_ENTRIES,
  THREE_D_PREVIEW_TTL_MS as PREVIEW_TTL_MS,
} from "../config/limits.js";

export type ThreeDJobSseEvent =
  | { type: "snapshot"; job: ThreeDJobState }
  | { type: "stage"; job: ThreeDJobState }
  | { type: "progress"; job: ThreeDJobState }
  | { type: "log"; jobId: string; entry: ThreeDExecutionLogItem }
  | { type: "preview"; jobId: string; preview: ThreeDPreviewStageRef; job: ThreeDJobState }
  | { type: "done"; job: ThreeDJobState }
  | { type: "error"; job: ThreeDJobState };

const jobEventBus = new EventEmitter();
jobEventBus.setMaxListeners(200);

const activeJobAbortControllers = new Map<string, AbortController>();

interface StoredPreviewEntry {
  jobId: string;
  stage: ThreeDProgressivePreviewStage;
  buffer: Buffer;
  createdAt: number;
}

const previewBufferStore = new Map<string, StoredPreviewEntry>();

function previewKey(jobId: string, stage: ThreeDProgressivePreviewStage): string {
  return `${jobId}:${stage}`;
}

function prunePreviewStore(): void {
  const now = Date.now();
  for (const [key, entry] of previewBufferStore.entries()) {
    if (now - entry.createdAt > PREVIEW_TTL_MS) {
      previewBufferStore.delete(key);
    }
  }
  while (previewBufferStore.size > MAX_PREVIEW_ENTRIES) {
    const oldestKey = previewBufferStore.keys().next().value;
    if (!oldestKey) break;
    previewBufferStore.delete(oldestKey);
  }
}

export function storePreviewGlb(
  jobId: string,
  stage: ThreeDProgressivePreviewStage,
  buffer: Buffer
): number {
  prunePreviewStore();
  const key = previewKey(jobId, stage);
  // Delete and re-insert to keep LRU insertion order fresh
  previewBufferStore.delete(key);
  previewBufferStore.set(key, {
    jobId,
    stage,
    buffer,
    createdAt: Date.now(),
  });
  return buffer.byteLength;
}

export function getPreviewGlb(
  jobId: string,
  stage: ThreeDProgressivePreviewStage
): Buffer | null {
  prunePreviewStore();
  const entry = previewBufferStore.get(previewKey(jobId, stage));
  return entry ? entry.buffer : null;
}

export function cleanupJobPreviews(jobId: string): void {
  for (const [key, entry] of previewBufferStore.entries()) {
    if (entry.jobId === jobId) {
      previewBufferStore.delete(key);
    }
  }
}

export function registerJobAbortController(jobId: string): AbortController {
  const existing = activeJobAbortControllers.get(jobId);
  if (existing && !existing.signal.aborted) {
    existing.abort(new Error("Superseded by restarted job"));
  }
  const controller = new AbortController();
  activeJobAbortControllers.set(jobId, controller);
  return controller;
}

export function abortJobExecution(jobId: string, reason = "Cancelled by user"): boolean {
  const controller = activeJobAbortControllers.get(jobId);
  if (controller && !controller.signal.aborted) {
    controller.abort(new Error(reason));
    return true;
  }
  return false;
}

export function clearJobAbortController(jobId: string): void {
  activeJobAbortControllers.delete(jobId);
}

export function emitJobEvent(jobId: string, event: ThreeDJobSseEvent): void {
  jobEventBus.emit(`job:${jobId}`, event);
}

export function subscribeJobEvents(
  jobId: string,
  listener: (event: ThreeDJobSseEvent) => void
): () => void {
  const channel = `job:${jobId}`;
  jobEventBus.on(channel, listener);
  return () => {
    jobEventBus.off(channel, listener);
  };
}
