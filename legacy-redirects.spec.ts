import { expect, test } from "@playwright/test";

const categories = [
  ["/tables", "/collection?group=lounge-tables"],
  ["/chairs-stools/", "/collection?group=lounge-seating&subcategory=lounge-chairs"],
  ["/ut-furniture", "/collection"],
  ["/sofas-loveseats", "/collection?group=lounge-seating&subcategory=sofas-loveseats"],
  ["/benches-ottomans", "/collection?group=lounge-seating&subcategory=benches-ottomans"],
  ["/benches-ottomans1", "/collection?group=lounge-seating&subcategory=benches-ottomans"],
  ["/accents", "/collection?group=styling&subcategory=accents"],
  ["/bars1", "/collection?group=cocktail-bar&subcategory=bars"],
  ["/lounge-tables", "/collection?group=lounge-tables"],
  ["/about-us", "/atelier"],
  ["/rugs1", "/collection?group=rugs"],
  ["/ut-styling", "/collection?group=styling"],
  ["/ut-lighting", "/collection?group=lighting"],
] as const;

test("reported historical roots return one-hop HTTP redirects", async ({ request }) => {
  for (const [source, target] of categories) {
    const response = await request.get(source, { maxRedirects: 0 });
    expect(response.status(), source).toBe(301);
    expect(response.headers().location, source).toBe(target);
    expect(response.headers()["x-content-type-options"], source).toBe("nosniff");
  }
  const head = await request.head("/tables", { maxRedirects: 0 });
  expect(head.status()).toBe(301);
  expect(head.headers().location).toBe("/collection?group=lounge-tables");
});

test("each category destination renders and retains its existing canonical", async ({
  request,
}) => {
  for (const destination of new Set(categories.map(([, target]) => target))) {
    const target = await request.get(destination, { maxRedirects: 0 });
    expect(target.status(), destination).toBe(200);
    const canonicalPath = destination.split("?")[0];
    expect(await target.text(), destination).toMatch(
      new RegExp(
        `<link(?=[^>]*rel="canonical")(?=[^>]*href="https://eclectichive.com${canonicalPath}")[^>]*>`,
      ),
    );
  }
});

for (const [source, slug, title] of [
  [
    "/tables/dublin-trunk-coffee-table",
    "dublin-trunk-coffee-table-3084",
    "DUBLIN TRUNK COFFEE TABLE",
  ],
  ["/chairs-stools/axel-bar-stool-co", "axel-bar-stool-161", "AXEL BAR STOOL"],
  ["/rugs1/atlas", "atlas-8x10-turkish-rug-1630", "ATLAS 8X10 TURKISH RUG"],
] as const) {
  test(`${source} reaches the intended PDP and keeps its canonical`, async ({ request }) => {
    const response = await request.get(source, { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    const location = response.headers().location;
    expect(location).toBe(`/collection/${slug}`);
    const target = await request.get(location, { maxRedirects: 0 });
    expect(target.status()).toBe(200);
    const html = await target.text();
    expect(html.toUpperCase()).toContain(title);
    expect(html).toMatch(
      new RegExp(
        `<link(?=[^>]*rel="canonical")(?=[^>]*href="https://eclectichive.com/collection/${slug}")[^>]*>`,
      ),
    );
  });
}

test("fallbacks, existing redirects and canonical category URLs remain distinct", async ({
  request,
}) => {
  const retired = await request.get("/tables/retired-or-unrecognized", { maxRedirects: 0 });
  expect(retired.status()).toBe(302);
  expect(retired.headers().location).toBe("/collection?group=lounge-tables");
  expect(retired.headers()["cache-control"]).toBe("no-store");

  const outdoor = await request.get("/outdoor", { maxRedirects: 0 });
  expect(outdoor.status()).toBe(302);
  expect(outdoor.headers().location).toBe("/collection");

  const existing = await request.get("/tables1/dublin-trunk-coffee-table", { maxRedirects: 0 });
  expect(existing.status()).toBe(301);
  expect(existing.headers().location).toBe("/collection?view=dublin-trunk-coffee-table");

  const parent = await request.get("/collection/lounge-tables", { maxRedirects: 0 });
  expect(parent.status()).toBe(200);
  expect(await parent.text()).toMatch(
    /<link(?=[^>]*rel="canonical")(?=[^>]*href="https:\/\/eclectichive.com\/collection\/lounge-tables")[^>]*>/,
  );

  const browse = await request.get("/collection?group=lounge-tables", { maxRedirects: 0 });
  expect(browse.status()).toBe(200);
  expect(await browse.text()).toMatch(
    /<link(?=[^>]*rel="canonical")(?=[^>]*href="https:\/\/eclectichive.com\/collection")[^>]*>/,
  );
});
