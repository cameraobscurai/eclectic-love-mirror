import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useServerFn } from "@tanstack/react-start";
import { isStaleError } from "@/lib/app-error";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { X, Upload, Loader2, FolderOpen, LayoutGrid } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";

import { SortableThumb } from "./SortableThumb";
import { FocalEditor } from "./FocalEditor";
import { StoragePicker } from "./StoragePicker";
import {
  updateItemImages,
  setCardBackground,
  uploadItemImage,
} from "@/lib/inventory-images.functions";
import { publishCatalogOverlay } from "@/lib/photos-admin.functions";
import { usesFramedCover } from "@/lib/cover-framed";
import { fileToBase64 } from "@/lib/file-base64";
import { publishSoon } from "@/lib/publish-queue";

type Item = {
  id: string;
  rms_id: string | null;
  title: string;
  images: string[];
  card_background_url?: string | null;
  /** Fit inputs — let the focal preview render the real production rule. */
  category_slug?: string | null;
  dimensions?: string | null;
  /** Focal state must come from the row — a child re-fetch paints AUTO first
   *  and corrects later, i.e. a UI that lies about override state. */
  cover_focal_x?: number | null;
  cover_focal_y?: number | null;
  /** Baked derivative: when set, focal is not read by the public tile. */
  cover_framed_url?: string | null;
  /** Site category (`tableware`…), which decides framed vs live covers. */
  category?: string | null;
  /** Compare-and-swap token. Sent on every write so a second tab that saved
   *  first makes this tab's save fail loudly instead of clobbering it. */
  updated_at?: string | null;
};

type Props = {
  item: Item;
  onClose: () => void;
  onSaved: (next: { images: string[]; card_background_url: string | null }) => void;
  /** When true, render inline (no fixed modal shell, no backdrop, no close X). */
  embedded?: boolean;
};

export function ImageOrderEditor({ item, onClose, onSaved, embedded = false }: Props) {
  // Lock body scroll only when this owns its own overlay (parent drawer
  // already locks in embedded mode).
  useBodyScrollLock(!embedded);
  const [urls, setUrls] = useState<string[]>(item.images ?? []);
  const [bg, setBg] = useState<string | null>(item.card_background_url ?? null);
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [tab, setTab] = useState<"manage" | "pick">("manage");
  const [publishState, setPublishState] = useState<"idle" | "publishing" | "live">("idle");

  const lastSavedRef = useRef<string[]>(item.images ?? []);
  const openedWithRef = useRef<string | undefined>(item.images?.[0]);
  // Rolls forward on every successful write; the server returns the row's new
  // updated_at so the next save carries a fresh expectation.
  const expectedUpdatedAtRef = useRef<string | null>(item.updated_at ?? null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The order waiting on saveTimer, so closing the drawer can still save it.
  const pendingRef = useRef<string[] | null>(null);

  const update = useServerFn(updateItemImages);
  const publish = useServerFn(publishCatalogOverlay);
  const setBgFn = useServerFn(setCardBackground);
  const uploadFn = useServerFn(uploadItemImage);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // The public collection reads a PUBLISHED snapshot, not the database, so a
  // saved photo is invisible until one is written. The queue does that.
  const schedulePublish = useCallback(() => {
    publishSoon(publish, (s) => {
      setPublishState(s === "failed" ? "idle" : s);
      if (s === "live") {
        setTimeout(() => setPublishState((x) => (x === "live" ? "idle" : x)), 4000);
      }
    });
  }, [publish]);

  const flushSave = useCallback(
    async (next: string[]) => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      pendingRef.current = null;
      setSaveState("saving");
      try {
        const res = await update({
          data: {
            id: item.id,
            images: next,
            expectedLength: lastSavedRef.current.length,
            ...(expectedUpdatedAtRef.current
              ? { expectedUpdatedAt: expectedUpdatedAtRef.current }
              : {}),
          },
        });
        expectedUpdatedAtRef.current = res.updatedAt ?? expectedUpdatedAtRef.current;
        lastSavedRef.current = next;
        setSaveState("saved");
        setErrMsg(null);
        onSaved({ images: next, card_background_url: bg });
        schedulePublish();
      } catch (e) {
        const msg = (e as Error).message || "Save failed";
        setErrMsg(msg);
        setSaveState("error");
        // STALE = our expectedLength disagrees with the server. Rolling back
        // to lastSavedRef would re-send the same wrong expectation forever
        // and trap the user. Re-sync from the server instead.
        if (isStaleError(e)) {
          const { data: fresh } = await supabase
            .from("inventory_items")
            .select("images, card_background_url, updated_at")
            .eq("id", item.id)
            .single();
          const truth = (fresh?.images ?? []) as string[];
          lastSavedRef.current = truth;
          expectedUpdatedAtRef.current = (fresh?.updated_at as string | null) ?? null;
          setUrls(truth);
          if (fresh?.card_background_url !== undefined) {
            setBg(fresh.card_background_url as string | null);
          }
        } else {
          setUrls(lastSavedRef.current);
        }
        throw e;
      }
    },
    [item.id, update, onSaved, bg, schedulePublish],
  );

  const scheduleSave = useCallback(
    (next: string[]) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      pendingRef.current = next;
      saveTimer.current = setTimeout(() => {
        void flushSave(next)
          .then(() => {
            setTimeout(() => setSaveState((s) => (s === "saved" ? "idle" : s)), 3000);
          })
          .catch(() => {});
      }, 400);
    },
    [flushSave],
  );

  // Close handler: flush any pending save before unmounting so the star /
  // reorder / delete the user just clicked actually persists.
  const handleClose = useCallback(async () => {
    if (saveTimer.current) {
      try {
        await flushSave(urls);
      } catch {
        // flushSave already surfaced the error + rolled back state.
        return;
      }
    }
    onClose();
  }, [flushSave, urls, onClose]);

  // Closing the drawer inside the 400 ms debounce used to throw the change
  // away. Embedded mode has no close handler of its own, so save on unmount.
  const flushRef = useRef(flushSave);
  flushRef.current = flushSave;
  useEffect(() => {
    return () => {
      if (pendingRef.current) void flushRef.current(pendingRef.current).catch(() => {});
      else if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  // Escape key closes the modal — keyboard-first users were trapped before.
  // Skipped in embedded mode so the parent drawer owns the Escape key.
  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleClose, embedded]);

  const apply = (next: string[]) => {
    setUrls(next);
    scheduleSave(next);
  };

  const handleDragStart = (e: DragStartEvent) => setActiveUrl(String(e.active.id));
  const handleDragEnd = (e: DragEndEvent) => {
    setActiveUrl(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = urls.indexOf(String(active.id));
    const newIdx = urls.indexOf(String(over.id));
    if (oldIdx === -1 || newIdx === -1) return;
    apply(arrayMove(urls, oldIdx, newIdx));
  };

  const promote = (url: string) => {
    if (urls[0] === url) return;
    apply([url, ...urls.filter((u) => u !== url)]);
  };
  const remove = (url: string) => {
    apply(urls.filter((u) => u !== url));
  };
  const toggleBackground = async (url: string) => {
    const next = bg === url ? null : url;
    setBg(next);
    try {
      const res = await setBgFn({
        data: {
          id: item.id,
          url: next,
          ...(expectedUpdatedAtRef.current
            ? { expectedUpdatedAt: expectedUpdatedAtRef.current }
            : {}),
        },
      });
      expectedUpdatedAtRef.current = res.updatedAt ?? expectedUpdatedAtRef.current;
      onSaved({ images: urls, card_background_url: next });
      schedulePublish();
    } catch (e) {
      setErrMsg((e as Error).message);
      setBg(bg);
    }
  };

  const handleFiles = async (files: FileList | File[]) => {
    setUploading(true);
    setErrMsg(null);
    const arr = Array.from(files);
    const appended: string[] = [];
    const failed: string[] = [];
    const skipped: string[] = [];
    try {
      for (const file of arr) {
        if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) {
          skipped.push(file.name);
          continue;
        }
        if (file.size > 10 * 1024 * 1024) {
          skipped.push(`${file.name} (over 10MB)`);
          continue;
        }
        // Per-file try: one bad upload must not discard the files that already
        // landed in storage. Anything that succeeded still gets attached below.
        try {
          const base64 = await fileToBase64(file);
          const res = await uploadFn({
            data: {
              id: item.id,
              rmsId: item.rms_id,
              filename: file.name,
              contentType: file.type as "image/jpeg" | "image/png" | "image/webp" | "image/avif",
              base64,
            },
          });
          appended.push(res.url);
        } catch (e) {
          failed.push(`${file.name}: ${(e as Error).message}`);
        }
      }
      if (appended.length) apply([...urls, ...appended]);
      const notes: string[] = [];
      if (failed.length) notes.push(`${failed.length} failed — ${failed.join("; ")}`);
      if (skipped.length) notes.push(`${skipped.length} skipped — ${skipped.join("; ")}`);
      if (notes.length) {
        setErrMsg(`${appended.length} of ${arr.length} added. ${notes.join(" · ")}`);
      }
    } finally {
      setUploading(false);
    }
  };

  // Re-fetch row on mount in case data is stale (single read, no refetch loop).
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("inventory_items")
        .select("images, card_background_url, updated_at")
        .eq("id", item.id)
        .single();
      if (data?.updated_at) expectedUpdatedAtRef.current = data.updated_at as string;
      if (data?.images) {
        setUrls(data.images as string[]);
        lastSavedRef.current = data.images as string[];
      }
      if (data?.card_background_url !== undefined) {
        setBg(data.card_background_url as string | null);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  const saveIndicator = (
    <span className="text-[11px] uppercase tracking-widest inline-flex items-center gap-2">
      {saveState === "saving" && (
        <span className="text-neutral-500 inline-flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Saving
        </span>
      )}
      {saveState === "saved" && <span className="text-emerald-600">Saved</span>}
      {saveState === "error" && (
        <span className="text-red-600" title={errMsg ?? ""}>
          Error — reverted
        </span>
      )}
      {publishState === "publishing" && (
        <span className="text-neutral-500 inline-flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Pushing to site
        </span>
      )}
      {publishState === "live" && <span className="text-emerald-700">Live on site</span>}
    </span>
  );

  const shellClass = embedded
    ? "bg-white w-full flex flex-col border border-neutral-200"
    : "bg-white max-w-5xl w-full max-h-[90vh] flex flex-col";

  const inner = (
    <div className={shellClass} onClick={(e) => e.stopPropagation()}>
      {/* Header — hidden in embedded mode (parent drawer already shows title) */}
      {!embedded && (
        <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3">
          <div>
            <h2 className="font-serif text-xl text-[hsl(var(--charcoal))]">{item.title}</h2>
            <p className="text-[10px] uppercase tracking-widest text-neutral-500 mt-0.5">
              {urls.length} {urls.length === 1 ? "image" : "images"} · RMS {item.rms_id ?? "—"}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {saveIndicator}
            <button
              onClick={() => void handleClose()}
              className="p-1 hover:bg-neutral-100 border border-neutral-300"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {embedded && (
        <div className="flex items-center justify-between px-5 py-2 border-b border-neutral-200 bg-neutral-50/60">
          <p className="text-[10px] uppercase tracking-widest text-neutral-500">
            {urls.length} {urls.length === 1 ? "image" : "images"} · first is the cover
          </p>
          {saveIndicator}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center border-b border-neutral-200 px-5">
        <TabBtn active={tab === "manage"} onClick={() => setTab("manage")}>
          <LayoutGrid className="h-3.5 w-3.5" /> Manage
        </TabBtn>
        <TabBtn active={tab === "pick"} onClick={() => setTab("pick")}>
          <FolderOpen className="h-3.5 w-3.5" /> Pick from storage
        </TabBtn>
      </div>

      {/* Body */}
      <div
        className={`flex-1 overflow-auto p-5 ${
          tab === "manage" && dropActive
            ? "bg-emerald-50/50 ring-2 ring-emerald-400 ring-inset"
            : ""
        }`}
        onDragOver={(e) => {
          if (tab !== "manage") return;
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDropActive(true);
          }
        }}
        onDragLeave={() => setDropActive(false)}
        onDrop={(e) => {
          if (tab !== "manage") return;
          if (e.dataTransfer.files.length) {
            e.preventDefault();
            setDropActive(false);
            void handleFiles(e.dataTransfer.files);
          }
        }}
      >
        {tab === "pick" ? (
          <StoragePicker
            rmsId={item.rms_id}
            existingUrls={urls}
            onPick={(picked) => {
              const next = [...urls, ...picked.filter((u) => !urls.includes(u))];
              apply(next);
              setTab("manage");
            }}
          />
        ) : urls.length === 0 ? (
          <div className="text-center py-16 text-neutral-500 text-sm">
            No images yet. Drop files here, upload below, or pick from storage.
          </div>
        ) : (
          <div className="space-y-5">
            <FocalEditor
              id={item.id}
              coverUrl={urls[0]}
              initialX={item.cover_focal_x ?? null}
              initialY={item.cover_focal_y ?? null}
              // The framed cover is a picture of the photo it was made from. After
              // the first photo changes, previewing it would show the old one.
              coverFramedUrl={
                usesFramedCover(item.category ?? null) && urls[0] === openedWithRef.current
                  ? (item.cover_framed_url ?? null)
                  : null
              }
              categorySlug={item.category_slug ?? null}
              dimensions={item.dimensions ?? null}
            />

            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={urls} strategy={rectSortingStrategy}>
                <div className="grid grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {urls.map((url, i) => (
                    <SortableThumb
                      key={url}
                      url={url}
                      index={i}
                      isCover={i === 0}
                      isBackground={bg === url}
                      onPromote={() => promote(url)}
                      onDelete={() => remove(url)}
                      onSetBackground={() => toggleBackground(url)}
                    />
                  ))}
                </div>
              </SortableContext>
              {/* Portalled to <body>. Inside the drawer, whose slide-in leaves a
                  transform behind, "fixed" is measured from the drawer: the
                  dragged photo sat 500px right of the pointer and always
                  dropped back where it started. */}
              {typeof document !== "undefined" &&
                createPortal(
                  <DragOverlay zIndex={100}>
                    {activeUrl && (
                      <div className="aspect-square w-full max-w-[180px] border-2 border-emerald-500 shadow-lg">
                        <img src={activeUrl} alt="" className="h-full w-full object-cover" />
                      </div>
                    )}
                  </DragOverlay>,
                  document.body,
                )}
            </DndContext>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="border-t border-neutral-200 px-5 py-3 flex items-center justify-between">
        <label className="inline-flex items-center gap-2 text-xs uppercase tracking-widest cursor-pointer whitespace-nowrap border border-neutral-300 px-3 py-1.5 hover:bg-neutral-50">
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          {uploading ? "Uploading…" : "Upload images"}
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/avif"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void handleFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
        </label>
        <p className="text-[10px] uppercase tracking-widest text-neutral-500">
          First photo is the cover · Drag to move
        </p>
      </div>
    </div>
  );

  if (embedded) return inner;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={() => void handleClose()}
    >
      {inner}
    </div>
  );
}

function TabBtn({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-2 text-[11px] uppercase tracking-widest border-b-2 -mb-px transition-colors ${
        active
          ? "border-neutral-900 text-neutral-900"
          : "border-transparent text-neutral-500 hover:text-neutral-800"
      }`}
    >
      {children}
    </button>
  );
}
