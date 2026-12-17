// Tile fit harness — measures rendered product silhouettes on the collection
// grid and checks them against the two numbers we actually care about:
//
//   silhouette mass ratio within a row  >= 0.65
//   floor-line spread within a row       <= 15px
//
// Tuning the fit solver by screenshot is what produced the last four
// regressions. This is the replacement: one command, same numbers every time.
//
//   node scripts/audit/tile-fit-harness.mjs                       # all groups
//   node scripts/audit/tile-fit-harness.mjs --group=lounge-seating
//   node scripts/audit/tile-fit-harness.mjs --baseline             # rewrite baseline
//   node scripts/audit/tile-fit-harness.mjs --url=http://localhost:8080
//
// CI compares against the committed baseline, never rewriting it.

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);

const BASE = args.url || "http://localhost:8080";
const WRITE_BASELINE = !!args.baseline;
const CI_MODE = !!args.ci;
const BASELINE_PATH = path.join(process.cwd(), "scripts/audit/tile-fit-baseline.json");

// Drift allowances in CI. Silhouette measurement is pixel sampling over CDN
// images, so a couple of pixels of noise is expected; a real fit or anchoring
// change moves well past these.
const MASS_TOLERANCE = 0.03;
const FLOOR_TOLERANCE = 4;

// Chromium resolution: prefer Playwright's own download, fall back to the
// system binary (the sandbox has /bin/chromium but no ms-playwright build).
const EXECUTABLE =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (!fs.existsSync(chromium.executablePath()) && fs.existsSync("/bin/chromium")
    ? "/bin/chromium"
    : undefined);

/**
 * Acceptance numbers.
 *
 * `massRatio` compares √(silhouette area), not width. Width is the wrong
 * invariant: a 52" loveseat SHOULD render narrower than a 96" sofa, and
 * forcing their widths to match is how the pipeline previously started
 * lying about real size. Visual mass is what the eye actually reads, and
 * the pipeline deliberately compresses the real-size signal, so the floor
 * on mass is where "truthful but not jarring" lives.
 *
 * `floorSpread` is the bottom-edge alignment of the silhouettes in a row —
 * the thing that makes a grid look set on one surface.
 */
export const THRESHOLDS = { massRatio: 0.65, floorSpread: 15 };

// One representative slice per parent. Subcategories are where mixed silhouette
// aspects collide, so the check runs against the slice, not the parent blend.
// Ids must match SUBS_BY_PARENT in src/lib/collection-parents.ts. A slice
// naming a category that no longer exists renders an empty grid, which is why
// these now throw rather than report a clean zero.
const SLICES = [
  { group: "lounge-seating", subcategory: "sofas-loveseats" },
  { group: "lounge-seating", subcategory: "lounge-chairs" },
  { group: "lounge-seating", subcategory: "benches" },
  { group: "lounge-tables", subcategory: "coffee-tables" },
  { group: "lounge-tables", subcategory: "side-tables" },
  { group: "lounge-tables", subcategory: "consoles" },
  { group: "cocktail-bar", subcategory: "bars" },
  { group: "cocktail-bar", subcategory: "bar-stools" },
  { group: "dining", subcategory: "dining-tables" },
  { group: "dining", subcategory: "dining-chairs" },
];

/**
 * Row membership is layout geometry, not the silhouette edge being tested.
 * A floating product must stay in its actual grid row even if its bottom
 * moves a long way from its neighbours (or crosses into the next row).
 */
export function groupIntoRows(tiles) {
  const rows = [];
  for (const tile of [...tiles].sort((a, b) => a.rowTop - b.rowTop)) {
    const row = rows.find((r) => Math.abs(r.anchor - tile.rowTop) <= 2);
    if (row) row.tiles.push(tile);
    else rows.push({ anchor: tile.rowTop, tiles: [tile] });
  }
  return rows.filter((r) => r.tiles.length > 1);
}

export function scoreRow(row) {
  const masses = row.tiles.map((t) => Math.sqrt(t.w * t.h));
  const bottoms = row.tiles.map((t) => t.bottom);
  const massRatio = Math.min(...masses) / Math.max(...masses);
  const floorSpread = Math.max(...bottoms) - Math.min(...bottoms);
  return {
    massRatio: Number(massRatio.toFixed(3)),
    widthRatio: Number(
      (Math.min(...row.tiles.map((t) => t.w)) / Math.max(...row.tiles.map((t) => t.w))).toFixed(3),
    ),
    floorSpread: Math.round(floorSpread),
    pass: massRatio >= THRESHOLDS.massRatio && floorSpread <= THRESHOLDS.floorSpread,
    tiles: row.tiles.map((t) => ({ title: t.title, w: t.w, h: t.h })),
  };
}

/**
 * Product tiles are selected structurally, via the `.product-tile-media`
 * wrapper that `ProductTile` renders. The previous heuristic ("alt text is
 * ALL CAPS") silently matched nothing once catalog titles started arriving in
 * Title Case with the uppercasing done in CSS — every slice reported 0 tiles.
 * Never identify tiles by their copy again.
 */
const TILE_IMG_SELECTOR = ".product-tile-media img";
const TILE_SELECTOR = ".collection-product-grid > li";

async function measureSlice(page, slice) {
  const url = `${BASE}/collection?group=${slice.group}&subcategory=${slice.subcategory}`;
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForSelector(TILE_IMG_SELECTOR, { timeout: 30000 });

  // Visit every actual tile, rather than jumping a fixed distance and hoping
  // IntersectionObserver saw it. Force offscreen layout for the audit only:
  // content-visibility:auto can otherwise return zero-size image rectangles.
  await page.addStyleTag({
    content: `${TILE_SELECTOR} { content-visibility: visible !important; }
      ${TILE_IMG_SELECTOR} { transition: none !important; }`,
  });
  await page.mouse.move(0, 0);
  const tileNodes = page.locator(TILE_SELECTOR);
  for (let i = 0; i < (await tileNodes.count()); i++) {
    await tileNodes.nth(i).evaluate((tile) => {
      tile.scrollIntoView({ behavior: "instant", block: "center" });
    });
    await tileNodes.nth(i).locator(TILE_IMG_SELECTOR).waitFor({ timeout: 15_000 });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const expectedTiles = await tileNodes.count();

  // Decode every tile image before measuring; a lazy image that has not
  // decoded reports naturalWidth 0 and would land in `broken`.
  await page.evaluate(async (sel) => {
    const imgs = [...document.querySelectorAll(sel)];
    await Promise.all(
      imgs.map(async (img) => {
        img.loading = "eager";
        await Promise.race([
          img.decode().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, 15_000)),
        ]);
      }),
    );
  }, TILE_IMG_SELECTOR);
  await page.waitForTimeout(600);

  // The <img> element box is NOT the product. It is a letterboxed frame with
  // whitespace around the silhouette, so measuring it reports the transform
  // scale rather than how big the sofa actually looks. Measure the silhouette:
  // find the non-background bbox in the natural image, map it through
  // object-contain into the element's content box, then into page space.
  const tiles = await page.evaluate(async (sel) => {
    const imgs = [...document.querySelectorAll(sel)];

    // The rendered <img> has no crossorigin attribute, so drawing it taints the
    // canvas. Re-fetch each source through an anonymous-CORS Image — the same
    // trick the app's own silhouette probe uses.
    const probeCache = new Map();
    const probe = (src) => {
      if (probeCache.has(src)) return probeCache.get(src);
      const p = new Promise((resolve) => {
        const im = new Image();
        im.crossOrigin = "anonymous";
        im.decoding = "async";
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = src;
        setTimeout(() => resolve(null), 15_000);
      });
      probeCache.set(src, p);
      return p;
    };

    const silhouette = (im) => {
      const w = im.naturalWidth;
      const h = im.naturalHeight;
      if (!w || !h) return null;
      const side = 160;
      const s = Math.min(1, side / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * s));
      const ch = Math.max(1, Math.round(h * s));
      const c = document.createElement("canvas");
      c.width = cw;
      c.height = ch;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      try {
        ctx.drawImage(im, 0, 0, cw, ch);
        const px = ctx.getImageData(0, 0, cw, ch).data;
        let x0 = cw,
          y0 = ch,
          x1 = -1,
          y1 = -1;
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            const i = (y * cw + x) * 4;
            if (px[i + 3] < 12) continue;
            if (px[i] > 244 && px[i + 1] > 244 && px[i + 2] > 244) continue;
            if (x < x0) x0 = x;
            if (x > x1) x1 = x;
            if (y < y0) y0 = y;
            if (y > y1) y1 = y;
          }
        }
        if (x1 < 0) return null;
        return { x0: x0 / cw, y0: y0 / ch, x1: (x1 + 1) / cw, y1: (y1 + 1) / ch };
      } catch {
        return null; // tainted canvas
      }
    };

    const out = [];
    await Promise.all(imgs.map((img) => probe(img.currentSrc || img.src)));
    for (const img of imgs) {
      const r = img.getBoundingClientRect();
      const title = (img.alt || "").trim();
      const rowTop =
        img.closest(".product-tile-media").getBoundingClientRect().top + window.scrollY;
      if (img.naturalWidth === 0) {
        out.push({ title, src: img.currentSrc || img.src, broken: true });
        continue;
      }
      if (r.width <= 0 || r.height <= 0 || Number(getComputedStyle(img).opacity) === 0) {
        out.push({ title, src: img.currentSrc || img.src, unmeasurable: true });
        continue;
      }
      const im = await probe(img.currentSrc || img.src);
      const box = im ? silhouette(im) : null;
      if (!box) {
        out.push({ title, src: img.currentSrc || img.src, unmeasurable: true });
        continue;
      }
      // object-contain: the drawn content is centred inside the element box.
      const natAspect = img.naturalWidth / img.naturalHeight;
      const boxAspect = r.width / r.height;
      const contentW = natAspect >= boxAspect ? r.width : r.height * natAspect;
      const contentH = natAspect >= boxAspect ? r.width / natAspect : r.height;
      const left = r.left + (r.width - contentW) / 2;
      const top = r.top + (r.height - contentH) / 2;
      out.push({
        title,
        rowTop,
        left: Math.round(left + contentW * box.x0),
        w: Math.round(contentW * (box.x1 - box.x0)),
        h: Math.round(contentH * (box.y1 - box.y0)),
        top: Math.round(top + contentH * box.y0 + window.scrollY),
        bottom: Math.round(top + contentH * box.y1 + window.scrollY),
      });
    }
    return out;
  }, TILE_IMG_SELECTOR);

  const measured = tiles.filter((t) => !t.broken && !t.unmeasurable);

  // Every rendered tile must participate. Dropping even one missing image
  // changes row membership and can turn a genuine regression into a pass.
  if (tiles.length === 0) {
    throw new Error(`no product tiles matched ${TILE_IMG_SELECTOR} at ${url}`);
  }
  if (measured.length < 2 || measured.length !== expectedTiles) {
    throw new Error(
      `only ${measured.length}/${expectedTiles} tiles measurable at ${url}; ` +
        `missing images: ${JSON.stringify(tiles.filter((t) => t.broken || t.unmeasurable))}`,
    );
  }

  const rows = groupIntoRows(measured).map(scoreRow);
  if (rows.length === 0) {
    throw new Error(`no multi-tile rows resolved from ${measured.length} tiles at ${url}`);
  }

  return {
    slice: `${slice.group}/${slice.subcategory}`,
    tiles: measured.length,
    found: tiles.length,
    broken: tiles.filter((t) => t.broken).map((t) => t.title),
    unmeasurable: tiles.filter((t) => t.unmeasurable).map((t) => t.title),
    rows,
    worstMassRatio: Math.min(...rows.map((r) => r.massRatio)),
    worstFloorSpread: Math.max(...rows.map((r) => r.floorSpread)),
    failing: rows.filter((r) => !r.pass).length,
  };
}

async function main() {
  const slices = args.group
    ? SLICES.filter((s) => s.group === args.group || `${s.group}/${s.subcategory}` === args.group)
    : SLICES;
  if (!slices.length) {
    console.error(`No slice matches --group=${args.group}`);
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: true, executablePath: EXECUTABLE });
  const context = await browser.newContext({ viewport: { width: 1280, height: 1800 } });
  const page = await context.newPage();

  const results = [];
  for (const slice of slices) {
    process.stdout.write(`measuring ${slice.group}/${slice.subcategory} ... `);
    try {
      const r = await measureSlice(page, slice);
      results.push(r);
      console.log(`${r.tiles} tiles, ${r.rows.length} rows, ${r.failing} failing`);
    } catch (e) {
      console.log(`FAIL ${e.message}`);
      results.push({ slice: `${slice.group}/${slice.subcategory}`, error: String(e) });
    }
  }
  await browser.close();

  console.log(
    `\n=== tile fit — mass>=${THRESHOLDS.massRatio}, floor<=${THRESHOLDS.floorSpread}px ===`,
  );
  let failing = 0;
  for (const r of results) {
    if (r.error) {
      console.log(`  ${r.slice.padEnd(34)} ERROR ${r.error}`);
      failing++;
      continue;
    }
    const mark = r.failing === 0 ? "ok  " : "MISS";
    console.log(
      `  ${mark} ${r.slice.padEnd(34)} worst mass ${String(r.worstMassRatio).padEnd(6)} worst floor ${String(r.worstFloorSpread).padEnd(4)}px  (${r.failing}/${r.rows.length} rows)`,
    );
    for (const row of r.rows.filter((x) => !x.pass)) {
      console.log(
        `        mass ${row.massRatio} width ${row.widthRatio} floor ${row.floorSpread}px : ${row.tiles.map((t) => `${t.title.slice(0, 26)} ${t.w}x${t.h}`).join(" | ")}`,
      );
    }
    failing += r.failing;
  }

  const payload = { generatedAt: new Date().toISOString(), thresholds: THRESHOLDS, results };
  if (args.report) fs.writeFileSync(args.report, JSON.stringify(payload, null, 2));
  if (WRITE_BASELINE) {
    if (results.some((r) => r.error)) throw new Error("cannot baseline unmeasurable slices");
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(payload, null, 2));
    console.log(`\nbaseline written: ${BASELINE_PATH}`);
    console.log(`\ntotal failing rows: ${failing}`);
    process.exit(0);
  }

  // CI mode judges against the baseline, not against absolute thresholds, so a
  // category can be intentionally retuned by committing a new baseline while an
  // unintentional drift still fails the build.
  let regressions = [];
  if (fs.existsSync(BASELINE_PATH)) {
    const base = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
    console.log("\n--- vs baseline ---");
    for (const r of results) {
      const b = base.results.find((x) => x.slice === r.slice);
      if (!b) {
        regressions.push(`${r.slice}: missing baseline`);
        continue;
      }
      if (r.error) {
        console.log(`  ${r.slice.padEnd(34)} ERROR`);
        regressions.push(`${r.slice}: harness error ${r.error}`);
        continue;
      }
      if (b.error) {
        regressions.push(`${r.slice}: invalid baseline`);
        continue;
      }
      const d = r.failing - b.failing;
      const massDrop = (b.worstMassRatio ?? 0) - (r.worstMassRatio ?? 0);
      const floorGrow = (r.worstFloorSpread ?? 0) - (b.worstFloorSpread ?? 0);
      const tag = d < 0 ? "improved" : d > 0 ? "REGRESSED" : "same";
      console.log(
        `  ${r.slice.padEnd(34)} ${b.failing} -> ${r.failing} failing rows (${tag})  mass ${b.worstMassRatio} -> ${r.worstMassRatio}  floor ${b.worstFloorSpread} -> ${r.worstFloorSpread}px`,
      );
      if (d > 0) regressions.push(`${r.slice}: failing rows ${b.failing} -> ${r.failing}`);
      if (massDrop > MASS_TOLERANCE)
        regressions.push(`${r.slice}: worst mass ratio ${b.worstMassRatio} -> ${r.worstMassRatio}`);
      if (floorGrow > FLOOR_TOLERANCE)
        regressions.push(
          `${r.slice}: worst floor spread ${b.worstFloorSpread}px -> ${r.worstFloorSpread}px`,
        );
    }
  } else if (CI_MODE) {
    console.error(`\nno baseline at ${BASELINE_PATH} — run with --baseline and commit it.`);
    process.exit(1);
  }

  console.log(`\ntotal failing rows: ${failing}`);

  if (CI_MODE) {
    if (regressions.length) {
      console.error(`\nFIT REGRESSION (${regressions.length}):`);
      for (const m of regressions) console.error(`  - ${m}`);
      process.exit(1);
    }
    console.log("\nno regression vs baseline.");
    process.exit(0);
  }

  process.exit(failing > 0 ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
