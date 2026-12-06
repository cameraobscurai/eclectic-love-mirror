import { createRoot } from "react-dom/client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  Outlet,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { Toaster } from "sonner";
import { InventoryEditDrawer } from "../../src/components/admin/InventoryEditDrawer";

const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";
const rows = Object.fromEntries(
  [firstId, secondId].map((id, index) => [
    id,
    {
      id,
      title: index ? "Sage White Wine Glass" : "Sage Red Wine Glass",
      rms_id: index ? "2951" : "2950",
      slug: index ? "sage-white" : "sage-red",
      images: [],
      quantity: index ? 200 : 300,
      description: "A fixture item used only in an isolated browser test.",
      dimensions_raw: '3"W x 6"H',
      collection_slug: "tableware",
      category_slug: "glassware",
      status: "available",
      public_ready: true,
    },
  ]),
);
const fixture = {
  firstId,
  secondId,
  rows,
  calls: [] as Array<{ name: string; data: unknown }>,
  failSave: false,
  failFamily: false,
  failVariant: false,
  delay: 0,
  family: {
    id: "33333333-3333-4333-8333-333333333333",
    title: "Sage Glassware",
    slug: "sage-glassware",
    option_name: null,
    lead_rms_id: "2950",
  },
  async call(name: string, args?: { data: Record<string, any> }) {
    const data = args?.data ?? {};
    fixture.calls.push({ name, data: structuredClone(data) });
    if (name === "getProduct") return structuredClone(rows[data.id]);
    if (name === "getMyRole") return { role: "staff" };
    if (name === "listProductAudit") return [];
    if (name === "listTaxonomyTree")
      return {
        collections: [{ slug: "tableware", label: "Tableware" }],
        categories: [{ slug: "glassware", label: "Glassware", collection_slug: "tableware" }],
      };
    if (name === "getFamilyForItem")
      return structuredClone({
        family: fixture.family,
        members: Object.values(rows).map((r, index) => ({
          ...r,
          variant_label: null,
          variant_cover_url: null,
          variant_sort_order: index,
        })),
      });
    if (fixture.delay) await new Promise((resolve) => setTimeout(resolve, fixture.delay));
    if (name === "updateProduct") {
      if (fixture.failSave) throw new Error("Fixture save rejected");
      Object.assign(rows[data.id], data.patch);
      return structuredClone(rows[data.id]);
    }
    if (name === "updateFamily") {
      if (fixture.failFamily) throw new Error("Fixture family save rejected");
      if (data.title) fixture.family.title = data.title;
      return structuredClone(fixture.family);
    }
    if (name === "updateVariant") {
      if (fixture.failVariant) throw new Error("Fixture variant save rejected");
      return {
        ...structuredClone(rows[data.itemId]),
        variant_label: data.variantLabel ?? null,
        variant_cover_url: null,
        variant_sort_order: 0,
      };
    }
    throw new Error(`Unexpected fixture mutation: ${name}`);
  },
};
Object.assign(window, { fixture });
function Editor() {
  const search = useSearch({ strict: false }) as { id?: string; cat?: string };
  const navigate = useNavigate();
  const [saved, setSaved] = useState(0);
  return (
    <>
      <p data-testid="saved-count">{saved}</p>
      <button
        onClick={() => navigate({ to: "/admin/photos", search: { id: firstId, cat: "tableware" } })}
      >
        Open fixture
      </button>
      {search.id && (
        <InventoryEditDrawer
          key={search.id}
          id={search.id}
          focus="photos"
          onOpenMember={(id) => navigate({ search: (old) => ({ ...old, id }) })}
          onClose={() => navigate({ search: (old) => ({ ...old, id: undefined }) })}
          onSaved={() => setSaved((n) => n + 1)}
        />
      )}
    </>
  );
}
const root = createRootRoute({
  component: () => (
    <>
      <Outlet />
      <Toaster />
    </>
  ),
});
const routes = ["/admin/photos", "/admin/products"].map((path) =>
  createRoute({
    getParentRoute: () => root,
    path,
    validateSearch: (search: Record<string, unknown>) => ({
      id: typeof search.id === "string" ? search.id : undefined,
      cat: typeof search.cat === "string" ? search.cat : undefined,
    }),
    component: Editor,
  }),
);
const router = createRouter({ routeTree: root.addChildren(routes) });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={new QueryClient()}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
