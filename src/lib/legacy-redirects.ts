// Only prefixes reported by North Star on Dec 14, 2026. Existing legacy
// route handlers (e.g. tables1, chairs-stools1, bars) are deliberately untouched.
import { isParentId } from "./collection-parents";
import type { CollectionProduct } from "./phase3-catalog";

type Product = Pick<
  CollectionProduct,
  "id" | "slug" | "sourceUrl" | "title" | "publicReady" | "collectionSlug" | "declaredCategory"
>;
type ArchivedProduct = Pick<CollectionProduct, "slug" | "categorySlug" | "title">;

interface LegacyRule {
  destination: string;
  // Outdoor has no declared equivalent: do not permanently equate it to all inventory.
  temporary?: boolean;
  informationOnly?: boolean;
  parents?: readonly string[];
  categories?: readonly string[];
  archiveCategories?: readonly string[];
}

const TABLE_CATEGORIES = [
  "coffee-tables",
  "side-tables",
  "consoles",
  "cocktail-tables",
  "community-tables",
  "dining-tables",
];

const BENCHES: LegacyRule = {
  destination: "/collection?group=lounge-seating&subcategory=benches-ottomans",
  categories: ["benches", "ottomans"],
  archiveCategories: ["benches-ottomans1", "lounge"],
};

const RULES = new Map<string, LegacyRule>([
  [
    "tables",
    {
      destination: "/collection?group=lounge-tables",
      categories: TABLE_CATEGORIES,
      archiveCategories: ["tables1", "lounge-tables", "cocktail-bar", "dining"],
    },
  ],
  [
    "chairs-stools",
    {
      destination: "/collection?group=lounge-seating&subcategory=lounge-chairs",
      categories: ["lounge-chairs", "bar-stools", "dining-chairs"],
      archiveCategories: ["chairs-stools1", "lounge", "cocktail-bar", "dining"],
    },
  ],
  [
    "ut-furniture",
    {
      destination: "/collection",
      parents: ["lounge-seating", "lounge-tables", "cocktail-bar", "dining"],
      archiveCategories: [
        "lounge",
        "lounge-tables",
        "cocktail-bar",
        "dining",
        "tables1",
        "chairs-stools1",
        "sofas-loveseats1",
        "benches-ottomans1",
        "storage1",
      ],
    },
  ],
  [
    "sofas-loveseats",
    {
      destination: "/collection?group=lounge-seating&subcategory=sofas-loveseats",
      categories: ["sofas-loveseats"],
      archiveCategories: ["sofas-loveseats1", "lounge"],
    },
  ],
  ["benches-ottomans", BENCHES],
  [
    "accents",
    {
      destination: "/collection?group=styling&subcategory=accents",
      parents: ["styling"],
      archiveCategories: ["accents1", "styling"],
    },
  ],
  ["benches-ottomans1", BENCHES],
  [
    "bars1",
    {
      destination: "/collection?group=cocktail-bar&subcategory=bars",
      parents: ["cocktail-bar"],
      archiveCategories: ["cocktail-bar"],
    },
  ],
  ["outdoor", { destination: "/collection", temporary: true }],
  [
    "lounge-tables",
    {
      destination: "/collection?group=lounge-tables",
      parents: ["lounge-tables"],
      archiveCategories: ["lounge-tables", "tables1"],
    },
  ],
  ["about-us", { destination: "/atelier", informationOnly: true }],
  [
    "rugs1",
    {
      destination: "/collection?group=rugs",
      parents: ["rugs"],
      archiveCategories: ["rugs"],
    },
  ],
  [
    "ut-styling",
    {
      destination: "/collection?group=styling",
      parents: ["styling"],
      archiveCategories: ["styling", "accents1"],
    },
  ],
  [
    "ut-lighting",
    {
      destination: "/collection?group=lighting",
      parents: ["lighting"],
      categories: ["candlelighting"],
      archiveCategories: ["light"],
    },
  ],
]);

interface LegacyMatch {
  prefix: string;
  slug: string;
  rule: LegacyRule;
}

/** Only one historical product segment; never intercept other URL families. */
export function matchLegacyPath(pathname: string): LegacyMatch | null {
  const match = /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return null;
  const [, prefix, rawSlug = ""] = match;
  const rule = RULES.get(prefix);
  if (!rule || (rule.informationOnly && rawSlug)) return null;

  try {
    const slug = decodeURIComponent(rawSlug);
    if (slug.length > 200 || unsafeSegment(slug) || slug === "." || slug === "..") {
      return null;
    }
    return { prefix, slug, rule };
  } catch {
    return null;
  }
}

const unsafeSegment = (value: string) =>
  value.includes("/") ||
  value.includes("\\") ||
  [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);

const key = (value: string) => value.normalize("NFKC").toLowerCase();
// Title equality only, not substring, scoring, or a best-effort fuzzy match.
const titleKey = (value: string) =>
  key(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

function sourcePath(p: Product): { prefix: string; slug: string } | null {
  if (!p.sourceUrl) return null;
  try {
    const url = new URL(p.sourceUrl);
    if (url.hostname !== "eclectichive.com" && url.hostname !== "www.eclectichive.com") {
      return null;
    }
    const parts = url.pathname.replace(/\/$/, "").split("/");
    if (parts.length !== 3 || !parts[2]) return null;
    return { prefix: parts[1], slug: key(decodeURIComponent(parts[2])) };
  } catch {
    return null;
  }
}

function eligible(p: Product, rule: LegacyRule): boolean {
  return (
    (rule.parents?.includes(p.collectionSlug ?? "") ?? false) ||
    (rule.categories?.includes(p.declaredCategory ?? "") ?? false)
  );
}

function canonicalProduct(p: Product): boolean {
  // The PDP loader reserves parent slugs and only serves top-level catalog
  // products. Do not generate links to drafts, nested variants or parent IDs.
  return (
    p.publicReady !== false &&
    !!p.slug &&
    p.slug.length <= 200 &&
    !isParentId(p.slug) &&
    !unsafeSegment(p.slug) &&
    p.slug !== "." &&
    p.slug !== ".."
  );
}

/**
 * Resolve an actual public PDP slug, with evidence in descending order:
 * exact historical source path; unique current source/canonical slug in
 * the matching taxonomy; unique archived title joined to current title.
 * Ambiguous matches do not pick a product. Retired items fall back to browse.
 */
export function resolveLegacyProduct(
  match: LegacyMatch,
  products: readonly Product[],
  archived: readonly ArchivedProduct[] = [],
): string | null {
  const slug = key(match.slug);
  if (!slug) return null;
  const live = products.filter(canonicalProduct);
  const exactPath = live.filter((p) => {
    const source = sourcePath(p);
    return source?.prefix === match.prefix && source.slug === slug;
  });
  if (exactPath.length) return exactPath.length === 1 ? exactPath[0].slug : null;

  // No declared outdoor collection, so only an exact source path (above)
  // or exact current canonical slug is defensible for that prefix.
  const candidates = live.filter((p) => eligible(p, match.rule));
  const source = candidates.filter((p) => sourcePath(p)?.slug === slug);
  if (source.length) return source.length === 1 ? source[0].slug : null;

  const canonical = (match.rule.temporary ? live : candidates).filter((p) => key(p.slug) === slug);
  if (canonical.length) return canonical.length === 1 ? canonical[0].slug : null;

  // RMS-backed canonical slugs may append the exact numeric inventory ID.
  const rms = candidates.filter(
    (p) =>
      /^\d+$/.test(p.id) &&
      key(p.slug).endsWith(`-${p.id}`) &&
      key(p.slug).slice(0, -(p.id.length + 1)) === slug,
  );
  if (rms.length) return rms.length === 1 ? rms[0].slug : null;

  // The May Squarespace mirror records the full old slug (including "-co")
  // and title. A title join is safe only when both sides are unambiguous.
  const titles = new Set(
    archived
      .filter(
        (p) =>
          (p.categorySlug === match.prefix ||
            match.rule.archiveCategories?.includes(p.categorySlug)) &&
          key(p.slug) === slug,
      )
      .map((p) => titleKey(p.title))
      .filter(Boolean),
  );
  if (titles.size !== 1) return null;
  const historical = candidates.filter((p) => titles.has(titleKey(p.title)));
  return historical.length === 1 ? historical[0].slug : null;
}

/**
 * Only old document GET/HEAD requests are handled. Leave the current router,
 * canonical tags, sitemap, existing redirects and non-read requests alone.
 * Unmatched pieces get a temporary browse fallback (never a false 301).
 */
export async function legacyRedirect(
  request: Request,
  loadCatalog: () => Promise<readonly Product[]>,
  loadArchive: () => Promise<readonly ArchivedProduct[]>,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const match = matchLegacyPath(new URL(request.url).pathname);
  if (!match) return null;

  let location = match.rule.destination;
  let status = match.rule.temporary || match.slug ? 302 : 301;
  if (match.slug) {
    try {
      const products = await loadCatalog();
      const exact = resolveLegacyProduct(match, products);
      const slug = exact ?? resolveLegacyProduct(match, products, await loadArchive());
      if (slug) {
        location = `/collection/${encodeURIComponent(slug)}`;
        status = 301;
      }
    } catch {
      // A catalog or archive failure must not turn an old link into a 500;
      // do not cache the fallback permanently in case lookup recovers.
    }
  }

  return new Response(null, {
    status,
    headers: { Location: location, ...(status === 302 ? { "Cache-Control": "no-store" } : {}) },
  });
}
