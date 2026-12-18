import { createMiddleware } from "@tanstack/react-start";
import { legacyRedirect } from "./legacy-redirects";

// Request-only and narrowly allowlisted. The catalog and archival mirror
// are lazy imports, so unrelated requests do not pay for either lookup.
export const legacyRedirectMiddleware = createMiddleware().server(async ({ request, next }) => {
  const response = await legacyRedirect(
    request,
    async () => {
      const { getCollectionCatalog } = await import("./phase3-catalog");
      return (await getCollectionCatalog()).products;
    },
    async () => {
      const { default: archive } = await import("@/data/phase3/phase3_catalog.json");
      return archive.products;
    },
  );
  return response ?? next();
});
