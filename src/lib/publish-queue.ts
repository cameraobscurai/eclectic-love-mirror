// One path from "saved" to "on the site" (R8), shared by every edit surface.
//
// Each surface used to run its own timer and its own publish call. Publishing
// reads the whole inventory, then moves one pointer, so two overlapping calls
// could finish out of order and put the older snapshot live: a photo changed
// back by itself. Everything now goes through one queue, one at a time.

import { toast } from "sonner";
import { invalidateCollectionCatalog } from "@/lib/phase3-catalog";
import { clearPublishPending, markPublishPending } from "@/lib/publish-pending";

export type PublishState = "publishing" | "live" | "failed";

/** Long enough to fold a burst of edits into one publish. */
const SETTLE_MS = 1_500;

let tail: Promise<unknown> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | null = null;
let failureShown = false;

/** Publish now, after any publish already running. Rejects if it fails. */
export function publishNow<T>(publish: () => Promise<T>): Promise<T> {
  const run = tail.then(async () => {
    const result = await publish();
    invalidateCollectionCatalog();
    // An edit saved meanwhile has its own publish waiting; stay lit for it.
    if (!timer) clearPublishPending();
    return result;
  });
  tail = run.catch(() => undefined);
  return run;
}

/** Publish shortly after the last edit. Outlives the component that asked. On
 *  failure the edit is still saved and the header Publish button stays lit. */
export function publishSoon(
  publish: () => Promise<unknown>,
  onState?: (state: PublishState) => void,
): void {
  markPublishPending();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    onState?.("publishing");
    publishNow(publish).then(
      () => {
        if (failureShown) toast.dismiss("publish-failed");
        failureShown = false;
        onState?.("live");
      },
      () => {
        onState?.("failed");
        failureShown = true;
        toast.error("Saved, but not on the site yet", {
          id: "publish-failed",
          duration: Infinity,
          action: { label: "Retry", onClick: () => publishSoon(publish, onState) },
        });
      },
    );
  }, SETTLE_MS);
}
