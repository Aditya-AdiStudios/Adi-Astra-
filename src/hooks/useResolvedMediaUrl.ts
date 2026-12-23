import { useEffect, useState } from "react";
import { resolveMediaUrl } from "../services/mediaStorage";

/**
 * Resolves any media reference (`idb-media:sha256:<hex>`, legacy `idb-img:`, remote URL,
 * blob:, or data:) into a displayable browser URL.
 * Pass `thumbnail: true` for gallery tiles to load the compact ~15 KB 256px Blob when stored.
 */
export function useResolvedMediaUrl(
  rawUrl: string | undefined | null,
  options?: { thumbnail?: boolean }
): string {
  const thumb = Boolean(options?.thumbnail);
  const [resolved, setResolved] = useState<string>(() => {
    if (!rawUrl) return "";
    if (rawUrl.startsWith("idb-media:") || rawUrl.startsWith("idb-img:")) return "";
    return rawUrl;
  });

  useEffect(() => {
    let active = true;
    if (!rawUrl) {
      setResolved("");
      return;
    }
    if (rawUrl.startsWith("blob:") || rawUrl.startsWith("data:")) {
      setResolved(rawUrl);
      return;
    }
    if (!rawUrl.startsWith("idb-media:") && !rawUrl.startsWith("idb-img:")) {
      setResolved(rawUrl);
    }

    resolveMediaUrl(rawUrl, { thumbnail: thumb })
      .then((url) => {
        if (active && url) setResolved(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [rawUrl, thumb]);

  return resolved;
}
