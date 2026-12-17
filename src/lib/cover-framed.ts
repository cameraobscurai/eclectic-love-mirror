/**
 * Frame Studio stores two immutable, verifier-gated derivatives at 600w and
 * 1200w. They already have the right canvas and encoding; do not send them
 * through a second CDN transform (which can fail independently of storage).
 * Preserve the content hash, query string, and any nonstandard stored URL.
 */
const SUFFIX_1200 = /-1200\.webp(?=[?#]|$)/i;

export function framedCoverSrc600(url: string): string {
  return url.replace(SUFFIX_1200, "-600.webp");
}

export function framedCoverSrcSet(url: string): string | undefined {
  const small = framedCoverSrc600(url);
  return small === url ? undefined : `${small} 600w, ${url} 1200w`;
}

/** Retry the other baked size, not the failed responsive candidate. */
export function alternateFramedCoverSrc(url: string, failedSrc: string): string | null {
  const small = framedCoverSrc600(url);
  if (small === url) return null;
  return failedSrc === url ? small : url;
}
