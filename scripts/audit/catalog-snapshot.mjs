// Before-and-after checker for the collection.
//
// Records every product tile the public site actually shows, then compares two
// recordings. Run it before and after any change to how the catalog is built.
// It only reads pages.
//
//   node scripts/audit/catalog-snapshot.mjs take before.json
//   node scripts/audit/catalog-snapshot.mjs take after.json
//   node scripts/audit/catalog-snapshot.mjs compare before.json after.json
//
// Options for `take`: --url=https://eclectichive.com  --only=rugs
// `compare` exits 1 when anything differs.

import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const argv = process.argv.slice(2);
const opts = Object.fromEntries(
  argv.filter((a) => a.startsWith("--")).map((a) => a.slice(2).split("=")),
);
const [command, ...files] = argv.filter((a) => !a.startsWith("--"));
const BASE = opts.url || "https://eclectichive.com";

// The category list is read from the app, so a new category is never skipped.
function slices() {
  const src = fs.readFileSync(path.join(process.cwd(), "src/lib/collection-parents.ts"), "utf8");
  const block = src.slice(src.indexOf("export const PARENT_SUBS"), src.indexOf("GROUP_TO_PARENT:"));
  const out = [];
  let parent = null;
  for (const line of block.split("\n")) {
    const p = line.match(/^ {2}"?([a-z0-9-]+)"?: \[/);
    if (p) parent = p[1];
    for (const m of line.matchAll(/id: "([a-z0-9-]+)"/g)) out.push(`${parent}/${m[1]}`);
  }
  return out.filter((s) => !opts.only || s.startsWith(opts.only));
}

async function readSlice(browser, slice) {
  const [group, subcategory] = slice.split("/");
  const page = await browser.newPage({
    viewport: { width: 1440, height: 12000 },
    ignoreHTTPSErrors: true,
    reducedMotion: "reduce",
  });
  try {
    await page.goto(`${BASE}/collection?group=${group}&subcategory=${subcategory}`, {
      waitUntil: "networkidle",
      timeout: 90000,
    });
    await page
      .locator(".product-tile-media")
      .first()
      .waitFor({ timeout: 8000 })
      .catch(() => {});

    // Keep scrolling until "load more" has nothing left to add.
    let count = -1;
    for (let same = 0; same < 3; ) {
      const now = await page.locator(".product-tile-media").count();
      same = now === count ? same + 1 : 0;
      count = now;
      await page.mouse.wheel(0, 20000);
      await page.waitForTimeout(500);
    }
    await page.evaluate(async () => {
      const imgs = [...document.querySelectorAll(".product-tile-media img")];
      imgs.forEach((i) => (i.loading = "eager"));
      await Promise.all(
        imgs.map(
          (i) =>
            i.complete ||
            new Promise((done) => {
              i.onload = i.onerror = done;
              setTimeout(done, 30000);
            }),
        ),
      );
    });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(1500);

    return await page.evaluate(() =>
      [...document.querySelectorAll(".product-tile-media")].map((media) => {
        const li = media.closest("li");
        const label = li.querySelector('[aria-label^="Open "]')?.getAttribute("aria-label");
        const img = media.querySelector("img");
        const box = media.getBoundingClientRect();
        const r = img?.getBoundingClientRect();
        const pct = (n) => Math.round((n / box.width) * 100);
        return {
          title: label ? label.slice(5) : (img?.alt ?? li.textContent.trim()),
          photo: img
            ? decodeURIComponent(new URL(img.currentSrc || img.src).pathname).replace(
                /^.*\/(object|render\/image)\/public\//,
                "",
              )
            : null,
          loaded: !!img && img.naturalWidth > 0,
          size: r
            ? [pct(r.width), pct(r.height), pct(r.left - box.left), pct(r.top - box.top)]
            : null,
        };
      }),
    );
  } finally {
    await page.close();
  }
}

async function take(file) {
  const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
  const executablePath = process.env.CHROME_PATH || undefined;
  const browser = await chromium.launch({ executablePath, proxy, args: ["--no-sandbox"] });
  const todo = slices();
  const result = {};
  const failed = [];
  let next = 0;
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (next < todo.length) {
        const slice = todo[next++];
        try {
          result[slice] = await readSlice(browser, slice);
        } catch (e) {
          failed.push(`${slice}: ${e.message.split("\n")[0]}`);
        }
        console.log(`${slice}: ${result[slice]?.length ?? "FAILED"}`);
      }
    }),
  );
  await browser.close();
  const categories = Object.fromEntries(todo.map((s) => [s, result[s] ?? null]));
  fs.writeFileSync(
    file,
    JSON.stringify({ takenAt: new Date().toISOString(), url: BASE, categories }, null, 1),
  );
  const tiles = Object.values(result).flat();
  console.log(`\n${tiles.length} tiles in ${Object.keys(result).length} categories -> ${file}`);
  console.log(`photos that did not load: ${tiles.filter((t) => t.photo && !t.loaded).length}`);
  console.log(`tiles with no photo: ${tiles.filter((t) => !t.photo).length}`);
  if (failed.length) {
    console.log(`could not read:\n  ${failed.join("\n  ")}`);
    process.exit(1);
  }
}

// Sizes are percentages of the tile; 2 points absorbs rounding.
const SIZE_SLACK = 2;

function diff(before, after) {
  const out = [];
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const cat of names) {
    const a = before[cat];
    const b = after[cat];
    if (!a || !b) {
      out.push(`${cat}: not recorded in the ${a ? "second" : "first"} run`);
      continue;
    }
    const keyed = (list) => {
      const seen = new Map();
      return new Map(
        list.map((t) => {
          const n = (seen.get(t.title) ?? 0) + 1;
          seen.set(t.title, n);
          return [n > 1 ? `${t.title} (#${n})` : t.title, t];
        }),
      );
    };
    const x = keyed(a);
    const y = keyed(b);
    for (const k of x.keys()) if (!y.has(k)) out.push(`${cat}: gone — ${k}`);
    for (const k of y.keys()) if (!x.has(k)) out.push(`${cat}: new — ${k}`);
    for (const [k, t] of x) {
      const u = y.get(k);
      if (!u) continue;
      if (t.photo !== u.photo) out.push(`${cat}: different photo — ${k}`);
      if (t.loaded && !u.loaded) out.push(`${cat}: photo no longer loads — ${k}`);
      if (t.size && u.size && t.size.some((v, i) => Math.abs(v - u.size[i]) > SIZE_SLACK))
        out.push(`${cat}: size or position changed — ${k} (${t.size} -> ${u.size})`);
    }
    const order = (m, other) => [...m.keys()].filter((k) => other.has(k)).join("|");
    if (order(x, y) !== order(y, x)) out.push(`${cat}: order changed`);
  }
  return out;
}

if (command === "take" && files[0]) {
  await take(files[0]);
} else if (command === "compare" && files[1]) {
  const [a, b] = files.map((f) => JSON.parse(fs.readFileSync(f, "utf8")).categories);
  const changes = diff(a, b);
  console.log(changes.length ? changes.join("\n") : "No differences.");
  console.log(`\n${changes.length} difference(s).`);
  process.exit(changes.length ? 1 : 0);
} else {
  console.log("usage: take <file> | compare <before> <after>");
  process.exit(2);
}
