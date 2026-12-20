export type InlineStatusVariant = "loading" | "success" | "error";

export interface InlineStatusPayload {
  id: string;
  message: string;
  variant: InlineStatusVariant;
  durationMs?: number;
  progress?: number;
}

export const ADI_INLINE_STATUS_EVENT = "adi-inline-status";
export const ADI_INLINE_STATUS_CLEAR_EVENT = "adi-inline-status-clear";

export function emitInlineStatus(payload: InlineStatusPayload): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<InlineStatusPayload>(ADI_INLINE_STATUS_EVENT, { detail: payload }));
}

export function clearInlineStatus(id?: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<{ id?: string }>(ADI_INLINE_STATUS_CLEAR_EVENT, { detail: { id } }));
}
