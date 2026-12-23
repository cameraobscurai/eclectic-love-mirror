// Which photo belongs to which option of a family (size, piece, finish).
//
// Each option is its own inventory record with its own photos, so the record
// answers this. File names are only a tie-break between photos the record
// already holds, never a way to borrow another record's photo.

import { imageKey } from "@/lib/family-cover";

export interface VariantPhotoInput {
  id: string;
  title: string;
  /** Photos on this option's own record, in staff order. */
  photos: readonly string[];
  /** Photo staff pinned to this option, when there is one. */
  pinned?: string | null;
}

function stem(url: string): string {
  const name = imageKey(url).replace(/\.[a-z0-9]+$/, "");
  // An upload's random hex name says nothing about size or piece.
  return /^[0-9a-f]{12,}$/.test(name) ? "" : name;
}

/** Words that tell options apart: not the family name, not in every title. */
function tellingWords(titles: readonly string[]): string[][] {
  const words = titles.map((t) =>
    t
      .toLowerCase()
      .split(/[^a-z]+/)
      .slice(1)
      .filter((w) => w.length > 1),
  );
  return words.map((own) => own.filter((w) => !words.every((other) => other.includes(w))));
}

function hasSize(url: string, title: string): boolean {
  const size = title.match(/(\d+(?:\.\d+)?)\s*["'″”’′]/)?.[1];
  const sizes: string[] = stem(url).match(/\d+(?:\.\d+)?/g) ?? [];
  return !!size && sizes.includes(size);
}

export function pickVariantPhotos(
  options: readonly VariantPhotoInput[],
): Map<string, string | null> {
  const carriers = new Map<string, number>();
  for (const option of options) {
    for (const key of new Set(option.photos.map(imageKey))) {
      carriers.set(key, (carriers.get(key) ?? 0) + 1);
    }
  }
  const count = (url: string) => carriers.get(imageKey(url)) ?? 0;
  const words = tellingWords(options.map((o) => o.title));

  const out = new Map<string, string | null>();
  options.forEach((option, i) => {
    const pinned = option.pinned
      ? option.photos.find((p) => imageKey(p) === imageKey(option.pinned!))
      : undefined;
    // Compared left to right: size in the name, telling words, being this
    // record's alone. Ties keep the staff's photo order.
    const rank = (p: string) => [
      hasSize(p, option.title) ? 1 : 0,
      words[i].filter((w) => stem(p).includes(w)).length,
      -count(p),
    ];
    // A photo on every record of a larger family is the group shot, unless its
    // name says it is this size.
    const pool = option.photos.filter(
      (p) => !(options.length > 2 && count(p) === options.length) || hasSize(p, option.title),
    );
    const best = [...pool].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      return rb[0] - ra[0] || rb[1] - ra[1] || rb[2] - ra[2];
    })[0];
    out.set(option.id, pinned ?? best ?? null);
  });
  return out;
}

export interface VariantPhotoRecord {
  id: string;
  imageUrl?: string | null;
  photos?: readonly string[];
}

/** Which option a gallery photo shows, or null for the group shot. */
export function ownerOfPhoto<T extends VariantPhotoRecord>(
  url: string,
  variants: readonly T[],
): T | null {
  const key = imageKey(url);
  const chosen = variants.find((v) => v.imageUrl && imageKey(v.imageUrl) === key);
  if (chosen) return chosen;
  // Extra angles belong to the one record holding them; a set photo never does.
  if (/\bset\b/.test(stem(url))) return null;
  const holders = variants.filter((v) => v.photos?.some((p) => imageKey(p) === key));
  return holders.length === 1 ? holders[0] : null;
}
