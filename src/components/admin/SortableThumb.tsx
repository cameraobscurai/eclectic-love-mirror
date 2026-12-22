import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { SyntheticEvent } from "react";
import { Trash2, Image as ImageIcon } from "lucide-react";

/** The whole photo is the drag handle; its buttons must stay plain buttons. */
const keepClick = (e: SyntheticEvent) => e.stopPropagation();

type Props = {
  url: string;
  index: number;
  isCover: boolean;
  isBackground: boolean;
  onPromote: () => void;
  onDelete: () => void;
  onSetBackground: () => void;
};

export function SortableThumb({
  url,
  index,
  isCover,
  isBackground,
  onPromote,
  onDelete,
  onSetBackground,
}: Props) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: url,
  });

  // Storage filename, decoded and stripped of the hash prefix uploads add.
  const fileLabel = decodeURIComponent(
    (url.split("?")[0].split("/").pop() ?? url).replace(/^[0-9a-f]{8,}-/i, ""),
  );

  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.3 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      aria-label={`${fileLabel}, photo ${index + 1}${isCover ? ", cover" : ""}. Drag to reorder`}
      className={`group relative aspect-square cursor-grab touch-manipulation bg-neutral-100 border active:cursor-grabbing ${
        isCover ? "border-emerald-500 border-2" : "border-neutral-300"
      }`}
    >
      <img
        draggable={false}
        src={url}
        alt={fileLabel}
        title={fileLabel}
        className="h-full w-full object-cover"
        loading="lazy"
      />

      {/* Filename — "when I click an image I need to see what it is". */}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/65 px-1 py-0.5 text-[9px] text-white opacity-0 transition-opacity group-hover:opacity-100">
        {fileLabel}
      </span>

      {isCover && (
        <span className="absolute top-1 left-1 bg-emerald-600 text-white text-[9px] uppercase tracking-widest px-1.5 py-0.5 font-semibold">
          Cover
        </span>
      )}
      {isBackground && !isCover && (
        <span className="absolute bottom-1 left-1 bg-indigo-600 text-white text-[9px] uppercase tracking-widest px-1.5 py-0.5">
          BG
        </span>
      )}

      {/* Always visible. This used to be a star that only appeared on hover, so
          nobody found it. */}
      {!isCover && (
        <button
          type="button"
          onClick={onPromote}
          onPointerDown={keepClick}
          onKeyDown={keepClick}
          className="absolute top-1 left-1 border border-neutral-400 bg-white px-1.5 py-0.5 text-[10px] font-medium text-neutral-900 hover:bg-emerald-600 hover:text-white"
        >
          Make cover
        </button>
      )}

      {/* Hover action bar */}
      <div className="absolute bottom-0 inset-x-0 flex justify-end gap-1 p-1 bg-gradient-to-t from-black/60 to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
        <button
          type="button"
          onClick={onSetBackground}
          onPointerDown={keepClick}
          onKeyDown={keepClick}
          title={isBackground ? "Backdrop set" : "Use as card backdrop"}
          className={`p-1 border border-neutral-300 ${
            isBackground ? "bg-indigo-500 text-white" : "bg-white/90 hover:bg-white"
          }`}
        >
          <ImageIcon className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onDelete}
          onPointerDown={keepClick}
          onKeyDown={keepClick}
          title="Remove"
          className="p-1 bg-white/90 hover:bg-red-50 border border-neutral-300 text-red-700"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
