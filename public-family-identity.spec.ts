import { expect, test } from "@playwright/test";

test("Sage member selection survives Quick View, PDP and inquiry review", async ({ page }) => {
  // This exercises only public reads and the browser's local inquiry list.
  // Never submit a lead, edit inventory, publish, or send analytics.
  await page.route("**/*", async (route) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(route.request().method())) {
      await route.abort();
      return;
    }
    await route.continue();
  });

  await page.goto("/collection?group=tableware&view=sage-glassware", {
    waitUntil: "domcontentloaded",
  });
  const dialog = page.getByRole("dialog", { name: /sage glassware/i });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByRole("button", { name: "CHOOSE A PIECE TO INQUIRE" })).toBeDisabled();
  await dialog
    .getByRole("list")
    .getByRole("button", { name: /Red Wine/i })
    .click();
  await dialog.getByRole("button", { name: "ADD TO INQUIRY", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("hive.inquiry.items.v1") ?? "[]")),
    )
    .toEqual(["2950"]);
  const fullPage = dialog.getByRole("link", { name: /full page/i });
  await expect(fullPage).toHaveAttribute("href", "/collection/sage-glassware?v=2950");
  await fullPage.click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/collection/sage-glassware" &&
      String(JSON.parse(url.searchParams.get("v") ?? "null")) === "2950",
  );
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Sage Glassware/i);
  await expect(page.getByRole("button", { name: "Added to inquiry", exact: true })).toBeVisible();
  const whiteWine = page.getByRole("button", { name: /^Sage White Wine Glass$/i });
  await whiteWine.click();
  await expect(whiteWine).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === "/collection/sage-glassware" &&
      String(JSON.parse(url.searchParams.get("v") ?? "null")) === "2951",
  );
  await page.getByRole("button", { name: "Add to inquiry", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem("hive.inquiry.items.v1") ?? "[]")),
    )
    .toEqual(["2950", "2951"]);
  await page.screenshot({ path: test.info().outputPath("sage-preview.png"), fullPage: true });
  await page.goto("/contact", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Sage Red Wine Glass", { exact: true })).toBeVisible();
  await expect(page.getByText("Sage White Wine Glass", { exact: true })).toBeVisible();
});
