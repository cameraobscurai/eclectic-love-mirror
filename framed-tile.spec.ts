import { expect, test, type Page } from "@playwright/test";
import { build } from "esbuild";
import { resolve } from "node:path";

let bundle: string;
test.beforeAll(async () => {
  const result = await build({
    entryPoints: [resolve("tests/fixtures/framed-product-tile.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    tsconfig: resolve("tsconfig.json"),
    plugins: [
      {
        name: "isolate-quick-view-preload",
        setup(builder) {
          builder.onResolve({ filter: /QuickViewModal$/ }, () => ({
            path: "noop",
            namespace: "fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents: "export const QuickViewModal = () => null;",
          }));
        },
      },
    ],
  });
  bundle = result.outputFiles[0]!.text;
});

const frame =
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="480"><rect width="600" height="480" fill="white"/><rect x="180" y="100" width="240" height="332" fill="black"/></svg>';
const shell =
  '<style>.product-tile-media{position:relative;width:100%;overflow:hidden}.product-tile-media img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}button{width:100%;}</style><div id="root"></div>';

async function mount(page: Page, fail: (url: string) => boolean) {
  const requests: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === "http://frame-fixture.test/") {
      return route.fulfill({ contentType: "text/html", body: shell });
    }
    requests.push(url);
    if (fail(url)) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: "image/svg+xml", body: frame });
  });
  await page.goto("http://frame-fixture.test/");
  await page.addScriptTag({ content: bundle });
  return requests;
}
const loaded = (page: Page) =>
  page
    .getByRole("img", { name: "Fixture chair" })
    .evaluate((img: HTMLImageElement) =>
      img.complete && img.naturalWidth > 0 ? img.currentSrc : "",
    );

test("renders verified derivatives directly and keeps the tile clickable", async ({ page }) => {
  const requests = await mount(page, () => false);
  await expect.poll(() => loaded(page)).toMatch(/chair-(600|1200)\.webp$/);
  expect(requests.some((url) => url.includes("/render/image/"))).toBe(false);
  await expect(page.getByRole("img", { name: "Fixture chair" })).toHaveCSS("transform", "none");
  await page.getByRole("button", { name: "Open Fixture chair" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-opened", "true");
});

test("recovers the alternate baked size when the selected size fails", async ({ page }) => {
  const requests = await mount(page, (url) => url.endsWith("-600.webp"));
  await expect.poll(() => loaded(page)).toMatch(/chair-1200\.webp$/);
  expect(requests.some((url) => url.endsWith("-600.webp"))).toBe(true);
  expect(requests.some((url) => url.includes("/render/image/"))).toBe(false);
});

test("falls back to the normal raw image if both baked sizes fail", async ({ page }) => {
  const requests = await mount(page, (url) => url.endsWith(".webp"));
  await expect.poll(() => loaded(page)).toMatch(/raw\.png$/);
  expect(requests.some((url) => url.endsWith("-600.webp"))).toBe(true);
  expect(requests.some((url) => url.endsWith("-1200.webp"))).toBe(true);
});
