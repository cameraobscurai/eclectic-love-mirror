import { describe, expect, it, vi } from "vitest";
import catalog from "@/data/inventory/current_catalog.json";
import archived from "@/data/phase3/phase3_catalog.json";
import { COMBINED_SUBS, isParentId, productMatchesSub } from "@/lib/collection-parents";
import { legacyRedirect, matchLegacyPath, resolveLegacyProduct } from "@/lib/legacy-redirects";
import type { CollectionProduct } from "@/lib/phase3-catalog";

const products = catalog.products as unknown as CollectionProduct[];
const archive = archived.products;
const loadCatalog = async () => products;
const loadArchive = async () => archive;
const redirect = (path: string, method = "GET") =>
  legacyRedirect(
    new Request(`https://eclectichive.com${path}`, { method }),
    loadCatalog,
    loadArchive,
  );

const categories = [
  ["tables", "/collection?group=lounge-tables"],
  ["chairs-stools", "/collection?group=lounge-seating&subcategory=lounge-chairs"],
  ["ut-furniture", "/collection"],
  ["sofas-loveseats", "/collection?group=lounge-seating&subcategory=sofas-loveseats"],
  ["benches-ottomans", "/collection?group=lounge-seating&subcategory=benches-ottomans"],
  ["accents", "/collection?group=styling&subcategory=accents"],
  ["benches-ottomans1", "/collection?group=lounge-seating&subcategory=benches-ottomans"],
  ["bars1", "/collection?group=cocktail-bar&subcategory=bars"],
  ["lounge-tables", "/collection?group=lounge-tables"],
  ["about-us", "/atelier"],
  ["rugs1", "/collection?group=rugs"],
  ["ut-styling", "/collection?group=styling"],
  ["ut-lighting", "/collection?group=lighting"],
] as const;

describe("December 14 legacy URL recovery", () => {
  it.each(categories)(
    "/%s lands at %s, with or without a trailing slash",
    async (prefix, target) => {
      const catalogLoader = vi.fn(loadCatalog);
      const archiveLoader = vi.fn(loadArchive);
      for (const ending of ["", "/"]) {
        const response = await legacyRedirect(
          new Request(`https://eclectichive.com/${prefix}${ending}`),
          catalogLoader,
          archiveLoader,
        );
        expect(response?.status).toBe(301);
        expect(response?.headers.get("Location")).toBe(target);
      }
      expect(catalogLoader).not.toHaveBeenCalled();
      expect(archiveLoader).not.toHaveBeenCalled();

      // Independently verify every selected group/subcategory has real products.
      const url = new URL(target, "https://eclectichive.com");
      const group = url.searchParams.get("group") ?? "";
      const sub = url.searchParams.get("subcategory") ?? "all";
      if (isParentId(group)) {
        expect(products.filter((p) => productMatchesSub(p, group, sub)).length).toBeGreaterThan(0);
      } else {
        expect(group).toBe("");
      }
    },
  );

  it.each([
    ["/tables/dublin-trunk-coffee-table", "dublin-trunk-coffee-table-3084", "3084"],
    [
      "/tables/aaron-matte-black-plank-coffee-table",
      "aaron-matte-black-plank-coffee-table-2861",
      "2861",
    ],
    ["/lounge-tables/boulder-36-coffee-table", "boulder-48-cast-coffee-table-3031", "3031"],
    ["/chairs-stools/axel-bar-stool-co", "axel-bar-stool-161", "161"],
    ["/chairs-stools/claude", "claude-white-upholstered-chair-1789", "1789"],
    [
      "/sofas-loveseats/brooklyn-plush-charcoal-sofa-co",
      "brooklyn-plush-charcoal-sofa-1770",
      "1770",
    ],
    [
      "/benches-ottomans1/blanc-white-%26-grey-cow-hide-ottoman-co/",
      "blanc-white-grey-cow-hide-ottoman-676",
      "676",
    ],
    ["/benches-ottomans/grey-hills-linen-ottoman-co", "grey-hills-linen-ottoman-129", "129"],
    ["/accents/ahsta-31-cream-terracotta-vase", "ahsta-31-cream-terracotta-vase-4015", "4015"],
    ["/bars1/amisa-midnight-bar", "amisa-midnight-bar-3146", "3146"],
    ["/rugs1/atlas", "atlas-8x10-turkish-rug-1630", "1630"],
    ["/ut-furniture/dublin-trunk-coffee-table", "dublin-trunk-coffee-table-3084", "3084"],
    ["/ut-styling/agatha-rustic-mini-vases", "agatha-rustic-mini-vases", null],
    ["/ut-lighting/amina-15-pendant-lantern", "amina-15-pendant-lantern-3452", "3452"],
  ])(
    "resolves %s to a real canonical product and not the raw old slug",
    async (source, slug, id) => {
      const response = await redirect(source);
      expect(response?.status).toBe(301);
      expect(response?.headers.get("Location")).toBe(`/collection/${slug}`);
      const hit = products.find((p) => p.slug === slug);
      expect(hit?.publicReady).toBe(true);
      if (id) expect(hit?.id).toBe(id);
      expect(isParentId(slug)).toBe(false);
    },
  );

  it("keeps the declared combined benches/ottomans filter intact", async () => {
    expect(COMBINED_SUBS["benches-ottomans"].members).toEqual(["benches", "ottomans"]);
    expect((await redirect("/benches-ottomans"))?.headers.get("Location")).toContain(
      "subcategory=benches-ottomans",
    );
  });

  it.each([
    ["/outdoor", "/collection"],
    ["/outdoor/unknown", "/collection"],
    ["/tables/retired-or-unrecognized", "/collection?group=lounge-tables"],
    ["/tables/alexey-white-acrylic-highboy-co", "/collection?group=lounge-tables"],
    [
      "/chairs-stools/amisa-midnight-bar",
      "/collection?group=lounge-seating&subcategory=lounge-chairs",
    ],
    ["/accents/atlas", "/collection?group=styling&subcategory=accents"],
  ])("uses a temporary fallback for %s instead of a made-up piece", async (source, target) => {
    const response = await redirect(source);
    expect(response?.status).toBe(302);
    expect(response?.headers.get("Location")).toBe(target);
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
  });

  it("does not choose between conflicting identities or expose non-public products", () => {
    const match = matchLegacyPath("/tables/dublin-trunk-coffee-table")!;
    const actual = products.find((p) => p.slug === "dublin-trunk-coffee-table-3084")!;
    expect(
      resolveLegacyProduct(match, [actual, { ...actual, id: "999", slug: "other-table" }]),
    ).toBe(null);
    expect(resolveLegacyProduct(match, [{ ...actual, publicReady: false }])).toBe(null);
  });

  it("does not convert a catalog outage into a permanent redirect or a server error", async () => {
    const response = await legacyRedirect(
      new Request("https://eclectichive.com/tables/dublin-trunk-coffee-table"),
      async () => {
        throw new Error("catalog unavailable");
      },
      loadArchive,
    );
    expect(response?.status).toBe(302);
    expect(response?.headers.get("Location")).toBe("/collection?group=lounge-tables");
  });

  it.each([
    "/",
    "/collection",
    "/collection/lounge-tables",
    "/collection/dublin-trunk-coffee-table-3084",
    "/tables1/dublin-trunk-coffee-table",
    "/chairs-stools1/claude",
    "/bars/amisa-midnight-bar",
    "/chairs",
    "/sofas",
    "/lighting",
    "/styling",
    "/rugs",
    "/about",
    "/atelier",
    "/sitemap.xml",
    "/admin",
    "/stylebrief/secret",
    "/api/public",
    "/tablespoon",
    "/about-us/not-a-page",
    "/tables/a/b",
    "/tables/%2F%2Fevil.example",
    "/tables/%E0%A4%A",
  ])("does not take over existing or unrelated route %s", async (path) => {
    expect(await redirect(path)).toBeNull();
  });

  it("supports HEAD, ignores non-read methods and never accepts an injected destination", async () => {
    expect((await redirect("/tables/", "HEAD"))?.status).toBe(301);
    expect(await redirect("/tables", "POST")).toBeNull();
    const response = await redirect("/tables?group=wrong&next=https://evil.example");
    expect(response?.headers.get("Location")).toBe("/collection?group=lounge-tables");
  });
});
