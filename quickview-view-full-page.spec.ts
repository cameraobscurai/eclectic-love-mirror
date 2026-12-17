import { test, expect, type Page } from "@playwright/test";

// Regression guard: the "View full page" link inside QuickView must navigate
// to /collection/<slug>, NOT dump the user back to the collection grid.
// Previously the <Link> was swallowed by the parent route's ?view state
// machine — we now use a plain <a href>, and this test locks that behavior.

test('QuickView "view full page" lands on the PDP', async ({ page }) => {
  test.setTimeout(60_000);

  // Grab any real product slug from the catalog snapshot, then open the
  // QuickView directly via the route's ?view=<slug> state param. This
  // avoids brittle tile-selector coupling while still exercising the exact
  // modal + "view full page" wiring users hit in production.
  await page.goto("/collection", { waitUntil: "domcontentloaded" });
  const slug = await page.evaluate(async () => {
    const res = await fetch("/src/data/inventory/current_catalog.json");
    const data = await res.json();
    return data.products?.[0]?.slug as string;
  });
  expect(slug, "catalog must expose at least one product slug").toBeTruthy();
  await page.goto(`/collection?view=${encodeURIComponent(slug)}`, {
    waitUntil: "domcontentloaded",
  });

  // Modal opens with the "View full page" link.
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  const link = dialog.getByRole("link", { name: /view full page/i });
  await expect(link).toBeVisible();

  // Href must point at a /collection/<slug> PDP — plain <a>, not intercepted.
  const href = await link.getAttribute("href");
  expect(href, "view full page link must have href").toBeTruthy();
  expect(href!).toMatch(/^\/collection\/[^/?#]+$/);

  await Promise.all([
    page.waitForURL(new RegExp(`${href!.replace(/[/]/g, "\\/")}$`), { timeout: 15_000 }),
    link.click(),
  ]);

  // Landed on the PDP, not bounced back to the grid.
  expect(new URL(page.url()).pathname).toBe(href);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

// Quick View is the middle layer between the grid and the PDP: clicking a
// tile must open the modal in place (?view=<slug>) and NOT navigate away.
test("tile click opens Quick View without leaving the collection page", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/collection?group=lounge-seating&cat=sofas-loveseats", {
    waitUntil: "domcontentloaded",
  });
  const tile = page.locator("button:has(.product-tile-media)").first();
  await tile.waitFor({ state: "visible", timeout: 30_000 });
  await tile.scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000); // let hydration attach the tile handler
  await tile.click();

  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: 10_000 });
  expect(new URL(page.url()).pathname).toBe("/collection");
  expect(new URL(page.url()).searchParams.get("view")).toBeTruthy();
  await expect(dialog.getByRole("link", { name: /view full page/i })).toBeVisible();
});

const INQUIRY_KEY = "hive.inquiry.items.v1";
const INQUIRY_PIECES = [
  { id: "2970", title: "ADELAIDE ANTIQUE ARM CHAIR", slug: "adelaide-antique-arm-chair-2970" },
  {
    id: "2861",
    title: "AARON MATTE BLACK PLANK COFFEE TABLE",
    slug: "aaron-matte-black-plank-coffee-table-2861",
  },
] as const;

async function storedInquiry(page: Page) {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[],
    INQUIRY_KEY,
  );
}

async function openInquiryPiece(page: Page, piece: (typeof INQUIRY_PIECES)[number]) {
  await page.goto(`/collection?q=${encodeURIComponent(piece.title)}&layout=grid`, {
    waitUntil: "domcontentloaded",
  });
  const dialog = page.locator("[data-quick-view]");
  const tile = page.getByRole("button", { name: `Open ${piece.title}`, exact: true });
  await expect(tile).toBeVisible({ timeout: 30_000 });
  // A hydrated tile opens the global masked peek, not the standalone PDP.
  await expect(async () => {
    if (!(await dialog.isVisible())) await tile.click({ timeout: 3_000 });
    await expect(dialog).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
  await expect(page).toHaveURL(new RegExp(`/collection/${piece.slug}$`));
  await expect(dialog.getByRole("heading", { name: piece.title, exact: true })).toBeVisible();
  return dialog;
}

for (const viewport of [
  { name: "desktop", width: 1440, height: 900, touch: false },
  { name: "mobile", width: 390, height: 844, touch: true },
] as const) {
  test.describe(`QuickView inquiry — ${viewport.name}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
    });

    test("review opens the form with the full inquiry intact", async ({ page }) => {
      // Read-only test: prevent analytics from leaving the browser; never
      // submit the form or touch production inventory.
      await page.route(/(?:google-analytics\.com|googletagmanager\.com)/, (route) => route.abort());

      const [first, second] = INQUIRY_PIECES;
      const dialog = await openInquiryPiece(page, first);
      const review = dialog.getByRole("link", { name: /^Review inquiry/i });
      const add = dialog.getByRole("button", { name: /^Add to inquiry$/i });
      const added = dialog.getByRole("button", { name: /^Added to inquiry$/i });
      const activate = async (control: typeof add) => {
        if (viewport.touch) await control.tap();
        else await control.click();
      };

      await expect(review).toHaveCount(0);
      await activate(add);
      await expect(added).toBeVisible();
      await expect(review).toHaveText("Review inquiry (1)");
      await expect.poll(() => storedInquiry(page)).toEqual([first.id]);
      await activate(added);
      await expect(review).toHaveCount(0);
      await expect.poll(() => storedInquiry(page)).toEqual([]);
      await activate(add);
      await expect(review).toHaveText("Review inquiry (1)");

      // A pre-existing inquiry persists when opening a different piece.
      await openInquiryPiece(page, second);
      await expect(add).toBeVisible();
      await expect(review).toHaveText("Review inquiry (1)");
      await activate(add);
      await expect(added).toBeVisible();
      await expect(review).toHaveText("Review inquiry (2)");
      await expect.poll(() => storedInquiry(page)).toEqual([first.id, second.id]);
      await expect(dialog.getByRole("link", { name: /view the full page/i })).toBeVisible();
      await expect(review).toHaveAttribute("href", "/contact#inquiry");

      // Capture the local GA4 call (sessionStorage survives document navigation).
      await page.evaluate(() => {
        window.gtag = (...args: unknown[]) => {
          if (args[0] === "event" && args[1] === "inquiry_review_clicked") {
            sessionStorage.setItem("test:inquiry-review", JSON.stringify(args[2]));
          }
        };
      });
      await activate(review);
      await expect(page).toHaveURL(/\/contact#inquiry$/);
      await expect(dialog).toHaveCount(0);
      await expect(page.locator("#inquiry form")).toBeVisible();
      await expect(page.locator("#inquiry form")).toBeInViewport();
      await expect(page.locator("#inquiry")).not.toHaveAttribute("inert", "");
      await expect(page.getByText("SELECTED FROM COLLECTION (02)", { exact: true })).toBeVisible();
      for (const piece of INQUIRY_PIECES) {
        await expect(
          page.locator("#inquiry li").getByText(piece.title, { exact: true }),
        ).toBeVisible({ timeout: 20_000 });
      }
      await expect.poll(() => storedInquiry(page)).toEqual([first.id, second.id]);
      expect(await page.evaluate(() => sessionStorage.getItem("test:inquiry-review"))).toBe(
        JSON.stringify({ source: "quick_view", item_count: 2 }),
      );

      // Reload and remove only one selection in the real contact form.
      await page.reload({ waitUntil: "domcontentloaded" });
      const row = page.locator("#inquiry li").filter({ hasText: first.title });
      await expect(row).toBeVisible({ timeout: 20_000 });
      await activate(row.getByRole("button", { name: "REMOVE", exact: true }));
      await expect(page.getByText("SELECTED FROM COLLECTION (01)", { exact: true })).toBeVisible();
      await expect(
        page.locator("#inquiry li").getByText(second.title, { exact: true }),
      ).toBeVisible();
      await expect.poll(() => storedInquiry(page)).toEqual([second.id]);
    });
  });
}
