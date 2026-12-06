import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the real handlers with a closed, in-memory Supabase boundary.
// No credentials, network requests, or production writes are involved.
const mock = vi.hoisted(() => {
  type Result = {
    data?: unknown;
    error?: { message: string } | null;
    count?: number | null;
  };
  type Query = { table: string; calls: Array<[string, ...unknown[]]> };
  const state = {
    results: {} as Record<string, Result[]>,
    queries: [] as Query[],
    uploads: [] as Array<{ key: string; blob: Blob; options: unknown }>,
    uploadFailure: "",
    manifest: '{"publishedAt":"2026-01-01T00:00:00.000Z"}',
    downloadFailure: false,
  };
  const supabaseAdmin = {
    from(table: string) {
      const query: Query = { table, calls: [] };
      state.queries.push(query);
      const chain = {
        select(...args: unknown[]) {
          query.calls.push(["select", ...args]);
          return chain;
        },
        update(...args: unknown[]) {
          query.calls.push(["update", ...args]);
          return chain;
        },
        eq(...args: unknown[]) {
          query.calls.push(["eq", ...args]);
          return chain;
        },
        gt(...args: unknown[]) {
          query.calls.push(["gt", ...args]);
          return chain;
        },
        order(...args: unknown[]) {
          query.calls.push(["order", ...args]);
          return chain;
        },
        range(...args: unknown[]) {
          query.calls.push(["range", ...args]);
          return chain;
        },
        single() {
          query.calls.push(["single"]);
          return chain;
        },
        maybeSingle() {
          query.calls.push(["maybeSingle"]);
          return chain;
        },
        then(resolve: (result: Result) => unknown) {
          const next = state.results[table]?.shift();
          if (!next) throw new Error(`Unexpected database query: ${table}`);
          return Promise.resolve(next).then(resolve);
        },
      };
      return chain;
    },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async (key: string, blob: Blob, options: unknown) => {
          state.uploads.push({ key, blob, options });
          return {
            error:
              state.uploadFailure && key.includes(state.uploadFailure)
                ? { message: "storage unavailable" }
                : null,
          };
        }),
        download: vi.fn(async () => ({
          data: state.downloadFailure ? null : new Blob([state.manifest]),
          error: state.downloadFailure ? { message: "storage unavailable" } : null,
        })),
      })),
    },
  };
  return { state, supabaseAdmin, audit: vi.fn(async () => undefined) };
});

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: mock.supabaseAdmin,
}));
vi.mock("@/integrations/supabase/admin-middleware", () => ({
  requireStaffOrAdmin: {},
}));
vi.mock("@/server/_audit.server", () => ({ audit: mock.audit }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    let validate = (data: unknown): unknown => data;
    const builder = {
      middleware: () => builder,
      inputValidator: (fn: typeof validate) => {
        validate = fn;
        return builder;
      },
      handler:
        (fn: (args: { data: unknown; context: { userId: string } }) => unknown) =>
        (args?: { data?: unknown }) =>
          Promise.resolve().then(() =>
            fn({
              data: validate(args?.data),
              context: { userId: "test-admin" },
            }),
          ),
    };
    return builder;
  },
}));

import { getPublishStatus, publishCatalogOverlay } from "../src/lib/photos-admin.functions";
import { reorderVariants, updateFamily, updateVariant } from "../src/lib/families-admin.functions";

const familyId = "11111111-1111-4111-8111-111111111111";
const firstId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";
const foreignId = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  mock.state.results = {
    product_families: [
      {
        data: [
          {
            id: familyId,
            title: "Sage",
            option_name: "Size",
            lead_rms_id: "sage-large",
          },
        ],
      },
    ],
    inventory_items: [
      {
        data: [
          {
            rms_id: "sage-small",
            family_id: familyId,
            family_position: 2,
            public_ready: true,
            status: "active",
            updated_at: "2026-01-02T00:00:00.000Z",
          },
        ],
      },
    ],
    deleted_items: [{ data: [{ rms_id: "honey-rocks", item_id: foreignId }] }],
    gallery_orders: [{ data: [{ gallery_slug: "dinner", order_keys: ["sage-small"] }] }],
  };
  mock.state.queries = [];
  mock.state.uploads = [];
  mock.state.uploadFailure = "";
  mock.state.manifest = '{"publishedAt":"2026-01-01T00:00:00.000Z"}';
  mock.state.downloadFailure = false;
  mock.audit.mockClear();
});

async function uploaded(index: number) {
  return JSON.parse(await mock.state.uploads[index].blob.text());
}
function expectNoManifest() {
  expect(mock.state.uploads.some(({ key }) => key === "catalog/manifest.json")).toBe(false);
  expect(mock.audit).not.toHaveBeenCalled();
}

describe("publication snapshot", () => {
  it("stages family identity, tombstones and gallery order before switching the manifest", async () => {
    await expect(publishCatalogOverlay()).resolves.toMatchObject({
      ok: true,
      count: 1,
      galleryCount: 1,
    });
    const overlay = await uploaded(0);
    expect(overlay.overlay["sage-small"]).toMatchObject({
      family_id: familyId,
      family_title: "Sage",
      family_option_name: "Size",
      family_lead_rms_id: "sage-large",
      family_position: 2,
    });
    expect(overlay.deleted).toEqual(["honey-rocks", foreignId]);
    expect(await uploaded(1)).toMatchObject({
      orders: { dinner: ["sage-small"] },
    });
    expect(mock.state.uploads.map(({ key }) => key)).toEqual([
      expect.stringMatching(/^catalog\/overlay-/),
      expect.stringMatching(/^catalog\/gallery-orders-/),
      "catalog/manifest.json",
    ]);
    expect(mock.state.uploads[0].options).toMatchObject({ upsert: false });
    expect(mock.state.uploads[1].options).toMatchObject({ upsert: false });
    expect(await uploaded(2)).toMatchObject({
      overlayKey: mock.state.uploads[0].key,
      galleryOrdersKey: mock.state.uploads[1].key,
    });
    expect(mock.audit).toHaveBeenCalledOnce();
  });

  it("suppresses a draft even if its stored public-ready flag is true", async () => {
    mock.state.results.inventory_items = [
      {
        data: [{ rms_id: "draft-member", status: "draft", public_ready: true }],
      },
    ];
    await publishCatalogOverlay();
    expect((await uploaded(0)).overlay["draft-member"].public_ready).toBe(false);
  });

  it("reads every inventory page in stable UUID order", async () => {
    mock.state.results.inventory_items = [
      {
        data: Array.from({ length: 1000 }, (_, i) => ({
          rms_id: `member-${i}`,
        })),
      },
      { data: [{ rms_id: "last-member" }] },
    ];
    await expect(publishCatalogOverlay()).resolves.toMatchObject({
      count: 1001,
    });
    const queries = mock.state.queries.filter(({ table }) => table === "inventory_items");
    expect(queries).toHaveLength(2);
    expect(queries[0].calls).toContainEqual(["range", 0, 999]);
    expect(queries[1].calls).toContainEqual(["range", 1000, 1999]);
    for (const query of queries) expect(query.calls).toContainEqual(["order", "id"]);
    expect((await uploaded(0)).overlay).toHaveProperty("last-member");
  });

  it.each([
    ["product_families", "PUBLISH_FAMILY_READ_FAILED"],
    ["inventory_items", "PUBLISH_READ_FAILED"],
    ["deleted_items", "PUBLISH_TOMBSTONE_READ_FAILED"],
  ])("keeps the prior publication when %s cannot be read", async (table, message) => {
    mock.state.results[table] = [{ error: { message: "read unavailable" } }];
    await expect(publishCatalogOverlay()).rejects.toThrow(message);
    expect(mock.state.uploads).toHaveLength(0);
    expectNoManifest();
  });

  it("keeps the prior publication when the gallery query fails", async () => {
    mock.state.results.gallery_orders = [{ error: { message: "gallery unavailable" } }];
    await expect(publishCatalogOverlay()).rejects.toThrow("PUBLISH_GALLERY_FAILED");
    expect(mock.state.uploads).toHaveLength(1);
    expectNoManifest();
  });

  it.each([
    ["overlay-", "PUBLISH_WRITE_FAILED"],
    ["gallery-orders-", "PUBLISH_GALLERY_FAILED"],
  ])("keeps the prior publication when the %s upload fails", async (key, message) => {
    mock.state.uploadFailure = key;
    await expect(publishCatalogOverlay()).rejects.toThrow(message);
    expectNoManifest();
  });

  it("reports a failed manifest switch without auditing a successful publish", async () => {
    mock.state.uploadFailure = "manifest.json";
    await expect(publishCatalogOverlay()).rejects.toThrow("PUBLISH_MANIFEST_FAILED");
    expect(mock.audit).not.toHaveBeenCalled();
  });
});

describe("publication status", () => {
  function counts() {
    mock.state.results = {
      inventory_items: [{ count: 2 }],
      deleted_items: [{ count: 3 }],
      product_families: [{ count: 1 }],
    };
  }
  it("includes item edits, deletions and family edits since the same published snapshot", async () => {
    counts();
    await expect(getPublishStatus()).resolves.toEqual({
      pending: 6,
      publishedAt: "2026-01-01T00:00:00.000Z",
    });
    for (const query of mock.state.queries) {
      expect(query.calls).toContainEqual([
        "gt",
        query.table === "deleted_items" ? "deleted_at" : "updated_at",
        "2026-01-01T00:00:00.000Z",
      ]);
    }
  });
  it("reports unknown status when the published manifest cannot be downloaded", async () => {
    mock.state.downloadFailure = true;
    await expect(getPublishStatus()).rejects.toThrow("PUBLISH_STATUS_UNAVAILABLE");
    expect(mock.state.queries).toHaveLength(0);
  });
  it.each(["{}", '{"publishedAt":"not-a-date"}'])(
    "reports unknown status for invalid publication dates (%s)",
    async (manifest) => {
      mock.state.manifest = manifest;
      await expect(getPublishStatus()).rejects.toThrow("PUBLISH_STATUS_UNAVAILABLE");
      expect(mock.state.queries).toHaveLength(0);
    },
  );
  it.each([
    ["inventory_items", "PUBLISH_INVENTORY_STATUS_FAILED"],
    ["deleted_items", "PUBLISH_TOMBSTONE_STATUS_FAILED"],
    ["product_families", "PUBLISH_FAMILY_STATUS_FAILED"],
  ])("does not present failed %s counts as zero pending changes", async (table, message) => {
    counts();
    mock.state.results[table] = [{ error: { message: "count unavailable" } }];
    await expect(getPublishStatus()).rejects.toThrow(message);
  });
});

describe("family member write boundaries", () => {
  it.each([
    ["duplicate", [firstId, firstId]],
    ["incomplete", [firstId]],
    ["foreign", [firstId, foreignId]],
  ])("rejects a %s reorder before writing any positions", async (_label, itemIds) => {
    mock.state.results.inventory_items = [{ data: [{ id: firstId }, { id: secondId }] }];
    await expect(reorderVariants({ data: { familyId, itemIds } })).rejects.toMatchObject({
      status: 400,
    });
    expect(
      mock.state.queries.some(({ calls }) => calls.some(([method]) => method === "update")),
    ).toBe(false);
  });
  it("reorders a complete family using both member UUID and family UUID on every write", async () => {
    mock.state.results.inventory_items = [
      { data: [{ id: firstId }, { id: secondId }] },
      { data: { id: secondId } },
      { data: { id: firstId } },
    ];
    await expect(
      reorderVariants({ data: { familyId, itemIds: [secondId, firstId] } }),
    ).resolves.toEqual({ ok: true, count: 2 });
    const writes = mock.state.queries.slice(1);
    expect(writes).toHaveLength(2);
    for (const [index, id] of [secondId, firstId].entries()) {
      expect(writes[index].calls).toContainEqual(["update", { family_position: index + 1 }]);
      expect(writes[index].calls).toContainEqual(["eq", "id", id]);
      expect(writes[index].calls).toContainEqual(["eq", "family_id", familyId]);
    }
  });
  it("targets the selected member UUID when saving its label", async () => {
    mock.state.results.inventory_items = [{ data: { id: secondId, variant_label: "Large" } }];
    await expect(
      updateVariant({ data: { itemId: secondId, variantLabel: "Large" } }),
    ).resolves.toMatchObject({ id: secondId });
    expect(mock.state.queries[0].calls).toContainEqual(["eq", "id", secondId]);
    expect(mock.state.queries[0].calls).toContainEqual(["update", { variant_label: "Large" }]);
  });
  it("rejects a landing piece outside the family before changing family metadata", async () => {
    mock.state.results.inventory_items = [{ data: null }];
    await expect(
      updateFamily({ data: { familyId, leadRmsId: "foreign-product" } }),
    ).rejects.toMatchObject({ status: 400 });
    expect(mock.state.queries).toHaveLength(1);
    expect(mock.state.queries[0].calls).toContainEqual(["eq", "family_id", familyId]);
    expect(mock.state.queries[0].calls).toContainEqual(["eq", "rms_id", "foreign-product"]);
  });
});
