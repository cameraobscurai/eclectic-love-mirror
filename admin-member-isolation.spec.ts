import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: [resolve("tests/fixtures/admin-member-editor.tsx")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: resolve("tsconfig.json"),
    plugins: [
      {
        name: "isolated-admin-backend",
        setup(builder) {
          builder.onResolve({ filter: /^@tanstack\/react-start$/ }, () => ({
            path: "server-hook",
            namespace: "fixture",
          }));
          builder.onResolve(
            { filter: /(?:products-admin|families-admin|taxonomy-admin)\.functions$/ },
            (args) => ({ path: args.path, namespace: "fixture" }),
          );
          builder.onResolve({ filter: /ImageOrderEditor$/ }, () => ({
            path: "photos",
            namespace: "fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({
            contents:
              args.path === "server-hook"
                ? "export const useServerFn = (fn) => fn;"
                : args.path === "photos"
                  ? "export const ImageOrderEditor = () => null;"
                  : [
                      "getProduct",
                      "updateProduct",
                      "listProductAudit",
                      "getMyRole",
                      "deleteProduct",
                      "listTaxonomyTree",
                      "assignTaxonomy",
                      "getFamilyForItem",
                      "updateFamily",
                      "updateVariant",
                      "reorderVariants",
                    ]
                      .map(
                        (name) =>
                          `export const ${name} = (args) => window.fixture.call('${name}', args);`,
                      )
                      .join("\n"),
            loader: "js",
          }));
        },
      },
    ],
  });
  bundle = result.outputFiles[0]!.text;
});
const red = "11111111-1111-4111-8111-111111111111";
const white = "22222222-2222-4222-8222-222222222222";
test.beforeEach(async ({ page }) => {
  await page.route("**/*", async (route) => {
    if (new URL(route.request().url()).hostname === "admin-fixture.test")
      return route.fulfill({ contentType: "text/html", body: '<div id="root"></div>' });
    return route.abort();
  });
  await page.goto(`http://admin-fixture.test/admin/photos?cat=tableware&id=${red}`);
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText("Part of a collection")).toBeVisible();
});

test("discard and cancel isolate item drafts, then save targets the selected UUID", async ({
  page,
}) => {
  await page.locator("#f-title").fill("Unsaved red draft");
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Unsaved red draft");
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await page.getByRole("button", { name: "Discard & switch" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Sage White Wine Glass");
  expect(new URL(page.url()).searchParams.get("id")).toBe(white);
  expect(new URL(page.url()).searchParams.get("cat")).toBe("tableware");
  await page.locator("#f-title").fill("Updated white fixture");
  await page.getByRole("button", { name: "Edit item Sage Red Wine Glass" }).click();
  await page.getByRole("button", { name: "Save & switch" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Sage Red Wine Glass");
  const writes = await page.evaluate(() =>
    (window as any).fixture.calls.filter((c: any) => c.name === "updateProduct"),
  );
  expect(writes).toEqual([
    { name: "updateProduct", data: { id: white, patch: { title: "Updated white fixture" } } },
  ]);
});

test("a failed save preserves the draft and prevents a member transition", async ({ page }) => {
  await page.evaluate(() => {
    (window as any).fixture.failSave = true;
  });
  await page.locator("#f-title").fill("Retry this red draft");
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await page.getByRole("button", { name: "Save & switch" }).click();
  await expect(page.getByText("Save failed — your edits are still here")).toBeVisible();
  await expect(page.locator("#f-title")).toHaveValue("Retry this red draft");
  expect(new URL(page.url()).searchParams.get("id")).toBe(red);
  await page.evaluate(() => {
    (window as any).fixture.failSave = false;
  });
  await page.getByRole("button", { name: "Save & switch" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Sage White Wine Glass");
});

test("family name drafts and in-flight family saves cannot be silently abandoned", async ({
  page,
}) => {
  await page.locator("#family-title").fill("Sage fixture family");
  await page.keyboard.press("Escape");
  await expect(
    page.getByText("Save or reset the family changes before leaving this item."),
  ).toBeVisible();
  await expect(page.locator("#family-title")).toHaveValue("Sage fixture family");
  await page.evaluate(() => {
    (window as any).fixture.delay = 400;
    (window as any).fixture.failFamily = true;
  });
  await page.getByRole("button", { name: "Save name" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Couldn't save the family name.")).toBeVisible();
  await expect(page.locator("#family-title")).toHaveValue("Sage fixture family");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("#f-title")).toHaveCount(0);
});

test("browser navigation asks before dropping an item draft", async ({ page }) => {
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Sage White Wine Glass");
  await page.locator("#f-title").fill("Keep this draft");
  let prompted = false;
  page.once("dialog", (dialog) => {
    prompted = true;
    return dialog.dismiss();
  });
  await page.evaluate(() => window.history.back());
  await expect.poll(() => prompted).toBe(true);
  await expect(page.locator("#f-title")).toHaveValue("Keep this draft");
  expect(new URL(page.url()).searchParams.get("id")).toBe(white);
});

test("failed variant autosave keeps its draft until explicitly reset", async ({ page }) => {
  await page.evaluate(() => {
    (window as any).fixture.failVariant = true;
  });
  const label = page.getByRole("textbox", { name: "Variant name for Sage Red Wine Glass" });
  await label.fill("Unsent red variant");
  await label.blur();
  await expect(page.getByText("Couldn't save that variant name.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit item Sage White Wine Glass" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(label).toHaveValue("Unsent red variant");
  await page.getByRole("button", { name: "Reset variant name", exact: true }).click();
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await expect(page.locator("#f-title")).toHaveValue("Sage White Wine Glass");
});

test("item inputs are locked while a save-and-switch request is pending", async ({ page }) => {
  await page.evaluate(() => {
    (window as any).fixture.delay = 700;
  });
  await page.locator("#f-title").fill("Saved red fixture");
  await page.getByRole("button", { name: "Edit item Sage White Wine Glass" }).click();
  await page.getByRole("button", { name: "Save & switch" }).click();
  await expect(page.locator("#f-title")).toBeDisabled();
  await expect(page.locator("#f-title")).toHaveValue("Sage White Wine Glass");
  const redRow = await page.evaluate((id) => (window as any).fixture.rows[id], red);
  expect(redRow.title).toBe("Saved red fixture");
});
