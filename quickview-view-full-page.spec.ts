import { test, expect, type Page } from "@playwright/test";

const FILTERED_COLLECTION = "/collection?group=lounge-seating&cat=sofas-loveseats";

async function openRenderedPiece(page: Page) {
  await page.goto(FILTERED_COLLECTION, { waitUntil: "domcontentloaded" });
  const tile = page.locator("button:has(.product-tile-media)").first();
  await expect(tile).toBeVisible({ timeout: 30_000 });
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("link", { name: /view the full page for/i }),
  });
  // The server-rendered button is visible before hydration attaches its
  // handler. Retry this harmless open until the actual interaction works.
  await expect(async () => {
    await tile.click();
    await expect(dialog).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
  const link = dialog.getByRole("link", { name: /view the full page for/i });
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/collection\/[^/?#]+$/);
  return { tile, dialog, link, href: href! };
}

// A baked catalog entry can be retired by the published overlay. Discover a
// currently rendered piece before exercising legacy ?view bookmark support.
test('QuickView "view full page" lands on the PDP', async ({ page }) => {
  test.setTimeout(60_000);
  const { href } = await openRenderedPiece(page);
  const slug = href.split("/").pop()!;
  await page.goto(`/collection?view=${encodeURIComponent(slug)}`, {
    waitUntil: "domcontentloaded",
  });
  const dialog = page.getByRole("dialog").filter({
    has: page.getByRole("link", { name: /view the full page for/i }),
  });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  const title = await dialog.getAttribute("aria-label");
  expect(title).toBeTruthy();
  const link = dialog.getByRole("link", { name: /view the full page for/i });
  await expect(link).toHaveAttribute("href", href);

  await Promise.all([page.waitForEvent("domcontentloaded"), link.click()]);

  expect(new URL(page.url()).pathname).toBe(href);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title!, { ignoreCase: true });
});

// Main already masks the address bar to the shareable PDP URL while keeping
// the collection mounted. Closing must restore its filters; "View full page"
// must leave the modal even though the address already displays the same URL.
test("tile Quick View preserves the collection beneath its canonical URL", async ({ page }) => {
  test.setTimeout(60_000);
  const { tile, dialog, link, href } = await openRenderedPiece(page);
  expect(new URL(page.url()).pathname).toBe(href);
  expect(new URL(page.url()).searchParams.has("view")).toBe(false);
  await expect(tile).toBeAttached();

  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page).toHaveURL(/\/collection\?/);
  expect(new URL(page.url()).searchParams.get("group")).toBe("lounge-seating");
  expect(new URL(page.url()).searchParams.get("cat")).toBe("sofas-loveseats");
  await expect(tile).toBeVisible();

  await tile.click();
  await expect(dialog).toBeVisible();
  const title = await dialog.getAttribute("aria-label");
  await Promise.all([page.waitForEvent("domcontentloaded"), link.click()]);
  expect(new URL(page.url()).pathname).toBe(href);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title!, { ignoreCase: true });
});
