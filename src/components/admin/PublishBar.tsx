import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { UploadCloud } from "lucide-react";
import { toast } from "sonner";

import { getPublishStatus, publishCatalogOverlay } from "@/lib/photos-admin.functions";
import {
  isPublishPending,
  subscribePublishPending,
  syncPublishPending,
} from "@/lib/publish-pending";
import { publishNow } from "@/lib/publish-queue";

/**
 * Global "Publish" control, mounted in the admin header on every /admin page.
 *
 * Products, photos and order publish themselves after a save (publish-queue).
 * This is the manual route: for the bulk tools that don't, for a publish that
 * failed, and for anyone who wants to be sure.
 */
export function PublishBar() {
  const publishFn = useServerFn(publishCatalogOverlay);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(isPublishPending());
  const [count, setCount] = useState<number | null>(null);

  // The store is the only thing that says whether the button is lit, so any
  // publish (this button, the sidebar, an automatic one) switches it off.
  useEffect(
    () =>
      subscribePublishPending((p) => {
        setPending(p);
        if (!p) setCount(null);
      }),
    [],
  );

  // Server truth: how many rows changed since the last published snapshot.
  // The in-memory flag above only survives the current page; this survives a
  // reload, a different browser, and edits made by someone else.
  const refresh = useCallback(async () => {
    try {
      const n = await syncPublishPending(async () => (await getPublishStatus()).pending);
      if (n !== null) setCount(n);
    } catch {
      /* status is advisory — never block the button on it */
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    const t = setInterval(() => void refresh(), 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(t);
    };
  }, [refresh]);

  const onClick = useCallback(async () => {
    setBusy(true);
    const id = toast.loading("PUBLISHING TO LIVE SITE…");
    try {
      const res = await publishNow(publishFn);
      toast.success(`PUBLISHED · ${res.count} PRODUCTS LIVE · THE SITE NOW MATCHES THE ADMIN`, {
        id,
      });
    } catch (e) {
      toast.error(`PUBLISH FAILED — ${(e as Error).message}`, { id });
    } finally {
      setBusy(false);
    }
  }, [publishFn]);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={
        pending
          ? `${count && count > 0 ? `${count} saved change${count === 1 ? "" : "s"}` : "Saved edits"} are not on the live site yet — click to publish`
          : "The live site matches the admin. Click to re-publish anyway."
      }
      className={`relative inline-flex items-center gap-1.5 border px-2.5 py-1 text-[10px] uppercase tracking-[0.22em] disabled:opacity-50 disabled:cursor-not-allowed ${
        pending
          ? "border-charcoal bg-charcoal text-cream animate-pulse"
          : "border-charcoal bg-charcoal text-cream hover:bg-charcoal/90"
      }`}
    >
      <UploadCloud className="h-3 w-3" aria-hidden />
      {busy
        ? "Publishing…"
        : pending
          ? count && count > 0
            ? `Publish ${count} change${count === 1 ? "" : "s"}`
            : "Publish changes"
          : "Publish"}
      {pending && !busy && (
        <span aria-hidden className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#c0552f]" />
      )}
    </button>
  );
}
