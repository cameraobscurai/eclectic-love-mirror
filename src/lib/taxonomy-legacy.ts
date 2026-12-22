// The old one-word `category` column still drives tile sizing and old links.
// Staff answer one question, "where does it live?", in the declared taxonomy;
// this fills in the old column so nobody is asked twice, in two vocabularies.

type Legacy = { category: string; subcategory: string | null };

const LEGACY: Record<string, Legacy> = {
  "lounge-seating/sofas-loveseats": { category: "seating", subcategory: "sofas-loveseats" },
  "lounge-seating/lounge-chairs": { category: "seating", subcategory: "chairs" },
  "lounge-seating/benches": { category: "seating", subcategory: "benches" },
  "lounge-seating/ottomans": { category: "seating", subcategory: "ottomans" },
  "lounge-tables/coffee-tables": { category: "tables", subcategory: "coffee-tables" },
  "lounge-tables/side-tables": { category: "tables", subcategory: "side-tables" },
  "lounge-tables/consoles": { category: "tables", subcategory: "consoles" },
  "cocktail-bar/bars": { category: "bars", subcategory: "bars" },
  "cocktail-bar/cocktail-tables": { category: "tables", subcategory: "cocktail-tables" },
  "cocktail-bar/community-tables": { category: "bars", subcategory: "community-tables" },
  "cocktail-bar/storage": { category: "storage", subcategory: "storage" },
  "cocktail-bar/bar-stools": { category: "bars", subcategory: "stools" },
  "dining/dining-tables": { category: "tables", subcategory: "dining-tables" },
  "dining/dining-chairs": { category: "seating", subcategory: "dining-chairs" },
  "dining/banquettes": { category: "seating", subcategory: "dining-chairs" },
  "tableware/dinnerware": { category: "tableware", subcategory: "dinnerware" },
  "tableware/flatware": { category: "tableware", subcategory: "flatware" },
  "tableware/glassware": { category: "tableware", subcategory: "glassware" },
  "tableware/serveware": { category: "serveware", subcategory: "serveware" },
  "lighting/chandeliers": { category: "chandeliers", subcategory: "chandeliers" },
  "lighting/table-lamps": { category: "lighting", subcategory: "lamps" },
  "lighting/floor-lamps": { category: "lighting", subcategory: "lamps" },
  "lighting/specialty": { category: "lighting", subcategory: "specialty" },
  "textiles/pillows": { category: "pillows-throws", subcategory: "pillows" },
  "textiles/throws": { category: "pillows-throws", subcategory: "throws" },
  "textiles/furs-pelts": { category: "furs-pelts", subcategory: null },
  "rugs/rugs": { category: "rugs", subcategory: "rugs" },
  "styling/accents": { category: "styling", subcategory: "accents" },
  "styling/candlelighting": { category: "candlelight", subcategory: "candlelight" },
  "styling/crates-baskets": { category: "styling", subcategory: "crates-baskets" },
  "large-decor/structures": { category: "large-decor", subcategory: "structures" },
  "large-decor/walls": { category: "large-decor", subcategory: "walls" },
  "large-decor/other": { category: "large-decor", subcategory: "other" },
};

/** Null for a pair this table does not know, so callers leave the row alone. */
export function legacyCategoryFor(
  collection: string | null | undefined,
  category: string | null | undefined,
): Legacy | null {
  return LEGACY[`${collection ?? ""}/${category ?? ""}`] ?? null;
}
