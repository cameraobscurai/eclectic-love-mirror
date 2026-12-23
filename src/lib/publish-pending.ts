/**
 * Tracks whether admin edits are saved to the database but not yet pushed to
 * the public site.
 *
 * The public collection reads a published snapshot, so a save is not the same
 * thing as "live". Without a visible signal, staff reorder photos, see
 * "Saved", and assume the site changed. This little store lets every edit
 * surface flag pending work and lets the header Publish button light up.
 */

let pending = false;
let publishes = 0;
const listeners = new Set<(p: boolean) => void>();

function emit() {
  for (const l of listeners) l(pending);
}

/** Call after any admin write that the public site should eventually show. */
export function markPublishPending(): void {
  if (pending) return;
  pending = true;
  emit();
}

/** Call after a successful publish. */
export function clearPublishPending(): void {
  publishes += 1;
  if (!pending) return;
  pending = false;
  emit();
}

/**
 * Ask the server how many changes are unpublished and light the button if any.
 * Returns null when a publish finished while waiting: that answer is out of date.
 */
export async function syncPublishPending(read: () => Promise<number>): Promise<number | null> {
  const before = publishes;
  const count = await read();
  if (publishes !== before) return null;
  if (count > 0) markPublishPending();
  return count;
}

export function isPublishPending(): boolean {
  return pending;
}

export function subscribePublishPending(fn: (p: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
