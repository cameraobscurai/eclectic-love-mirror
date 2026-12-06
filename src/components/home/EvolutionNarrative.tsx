import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * EvolutionNarrative
 * ------------------
 * Sticky single-fold manifesto with progressive reveal.
 *
 * Each line fades from dim → bright as the scroll position passes it,
 * then STAYS bright. The reader accumulates the manifesto line by line
 * instead of being held hostage to a single active line. Mirrors
 * droflower's PretextScrollReveal feel (read-through pacing) and
 * obscura's restraint (no flashy transforms).
 */

type Line = { text: string; emphasis?: "closer"; stanzaBreak?: boolean };

// Stanza breaks define where the manifesto takes a breath. Anything that
// isn't flagged sits on the standard line-rhythm. No other per-line spacing
// overrides anywhere — the grid is the grid.
const LINES: Line[] = [
  { text: "Growth doesn't happen all at once." },
  { text: "It happens in phases." },
  { text: "There's a beginning that's rooted in curiosity.", stanzaBreak: true },
  { text: "A time where things expand" },
  { text: "and start to take shape." },
  { text: "A shift toward refining what actually matters.", stanzaBreak: true },
  { text: "A moment where letting go becomes necessary." },
  { text: "And space to step back" },
  { text: "and see all of it clearly.", stanzaBreak: true },
  { text: "This isn't a reinvention." },
  { text: "It's a refinement." },
  { text: "A deeper understanding of what holds weight." },
  { text: "Of what lasts.", stanzaBreak: true },
  { text: "We are artists." },
  { text: "Designers." },
  { text: "Craftsmen." },
  { text: "This is our evolution.", emphasis: "closer", stanzaBreak: true },
];

// ─────────────────────────────────────────────────────────────────────────
// ANIMATION SCHEDULE — single source of truth.
//
// The wave is a reading cursor that travels down the poem at a constant
// pace per pixel of scroll. Both ends are anchored to MEASURED geometry,
// so every viewport gets the same choreography:
//
//   START  the poem's first line rises to READ_ANCHOR (fraction of the
//          viewport height) on its way up — the wave begins while the
//          block is still travelling, and carries straight through the
//          pin with no change of pace.
//   END    the closer line locks bright exactly BEAT before the sticky
//          releases. The section's height is derived from that, so there
//          is never pinned scroll with nothing happening.
//
//   ┌────────┬───────────────────────────────────────────────┬────────┐
//   │ ENTER  │                 READ (wave)                   │  BEAT  │
//   └────────┴──────────────┬────────────────────────────────┴────────┘
//                           └ section pins somewhere in here
//
//   ENTER : eyebrow rules draw, manifesto block lifts y+8 → 0 and goes
//           0.6 → 1 opacity, over ENTER_VH of scroll just before START.
//   READ  : per-line wave. The cursor moves through the poem in real
//           line-units (stanza gaps included, so the wave takes the same
//           breath the layout does). A line brightens over WINDOW units
//           ahead of the cursor and LOCKS bright once passed.
//   BEAT  : everything holds for one short breath, then the fold releases.
//
// Pace is tied to the type, not the window: each line costs PACE × its own
// line-height of scroll, so a 13" laptop and a 27" display read alike.
// ─────────────────────────────────────────────────────────────────────────

const LINE_HEIGHT = 1.4; // must match --line-height below
const STANZA_GAP_UNITS = 0.8; // must match --stanza-gap below

// Each line's position down the poem, in line-units (stanza gaps included).
const LINE_UNITS: number[] = (() => {
  let u = 0;
  return LINES.map((l, i) => {
    if (i > 0) u += 1 + (l.stanzaBreak ? STANZA_GAP_UNITS : 0);
    return u;
  });
})();
const LAST_UNIT = LINE_UNITS[LINE_UNITS.length - 1];
// Total vertical line-units the poem occupies. Also used to derive the max
// per-line font-size that still clears the footer on short viewports.
const POEM_LINE_UNITS = LAST_UNIT + 1;

// Scroll cost per line, in multiples of the line's own height.
const PACE_DESKTOP = 1.7;
const PACE_MOBILE = 2.0;
// The wave starts when the first line reaches this fraction of the viewport.
const READ_ANCHOR = 0.5;
// Scroll distance (in viewport heights) of the block fade-in before START.
const ENTER_VH = 0.18;
// Stillness after the closer lands, before sticky releases. Small + tight.
const BEAT_VH_DESKTOP = 0.1;
const BEAT_VH_MOBILE = 0.06;
// Never pin for less than this, however tall the viewport.
const MIN_TRAVEL_VH = 0.25;
// Minimum air (px) above the eyebrow and between the closer and the cards
// when the viewport is short enough that the poem has to scale down.
const CLEAR_PX = 20;

// Line-wave shape.
// WINDOW wide enough that the dim → bright transition feels like prose
// unfolding, not a hard cursor. DIM high enough that upcoming copy reads as
// "quiet, present" rather than ghosted.
const WINDOW = 2.4; // line-units of crossfade ahead of the cursor
const DIM_OPACITY = 0.32; // resting brightness for upcoming lines
const REVEAL_LIFT_PX = 6; // baseline shift during a line's reveal
// The cursor starts this many lines in, so the opening couplet is already
// lit when the manifesto arrives.
const READ_LOOKAHEAD = 1.1;

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
// Cubic ease-out — gentle landing on each line's full brightness.
const easeOut = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
// Smoothstep — soft phase-boundary transitions (no hard cuts).
const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

type Geometry = {
  vh: number; // visible viewport height, px
  linePx: number; // one line of the poem, px
  firstTop: number; // first line's top inside the pinned frame, px
  isMobile: boolean;
};

// SSR + first client render use this, so hydration always matches. Real
// values replace it on mount.
const FALLBACK_GEOMETRY: Geometry = { vh: 900, linePx: 27.5, firstTop: 60, isMobile: false };

// Everything the schedule needs, derived from measured geometry.
function schedule(geo: Geometry, reduced: boolean) {
  const { vh, linePx, firstTop, isMobile } = geo;
  const pace = isMobile ? PACE_MOBILE : PACE_DESKTOP;
  const beatPx = (isMobile ? BEAT_VH_MOBILE : BEAT_VH_DESKTOP) * vh;
  const enterPx = ENTER_VH * vh;
  // Scroll is measured in px past the pin (negative = still approaching).
  const startPx = -Math.max(READ_ANCHOR * vh - firstTop, 0);
  const readPx = pace * linePx * (LAST_UNIT - READ_LOOKAHEAD);
  // Pinned distance: whatever of the read is left after the pin, plus the
  // beat. Reduced motion shows the finished poem, so it needs no pin.
  const travelPx = reduced ? 0 : Math.max(startPx + readPx + beatPx, MIN_TRAVEL_VH * vh);
  const endPx = travelPx - beatPx;
  return { startPx, endPx, enterPx, travelPx };
}

export function EvolutionNarrative({ footer }: { footer?: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const poemRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const eyebrowRef = useRef<HTMLDivElement>(null);

  // Scroll position in px past the moment the section pins. Negative while
  // the section is still rising into place.
  const [scrolledPx, setScrolledPx] = useState(-1e6);
  const [geo, setGeo] = useState<Geometry>(FALLBACK_GEOMETRY);
  const [reduced, setReduced] = useState(false);
  // Max font-size (px) the poem can use without overflowing the available
  // area between the eyebrow rule and the footer links. Measured live so
  // the manifesto stays fluid on any viewport — never clips behind cards.
  const [poemMaxPx, setPoemMaxPx] = useState(20);

  const sched = schedule(geo, reduced);
  // Latest schedule + scroll, readable from the scroll handler without
  // re-binding it.
  const schedRef = useRef(sched);
  schedRef.current = sched;
  const scrolledRef = useRef(-1e6);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // ── Measure: type size cap + the geometry the schedule is anchored to ──
  useEffect(() => {
    if (typeof window === "undefined") return;
    const recompute = () => {
      const vh = window.innerHeight;
      const footerH = footerRef.current?.offsetHeight ?? 0;
      const eyebrowH = eyebrowRef.current?.offsetHeight ?? 0;
      // offsetHeight leaves out the eyebrow's bottom margin — count it, or
      // the block ends up taller than its frame on laptop-height screens
      // (eyebrow clipped at the top edge, closer sitting on the cards).
      const eyebrowGap = eyebrowRef.current
        ? parseFloat(getComputedStyle(eyebrowRef.current).marginBottom) || 0
        : 0;
      // Available vertical space for the poem block, keeping CLEAR_PX of
      // air above the eyebrow and between the closer line and the cards.
      const available = Math.max(vh - footerH - eyebrowH - eyebrowGap - 2 * CLEAR_PX, 120);
      // Each line-unit costs (fontSize * LINE_HEIGHT) px.
      setPoemMaxPx(available / (POEM_LINE_UNITS * LINE_HEIGHT));

      const poem = poemRef.current;
      const sticky = stickyRef.current;
      if (!poem || !sticky) return;
      // First line's top inside the pinned frame, in layout px. offsetTop
      // ignores transforms, so the reveal lift never feeds back into it.
      let firstTop = 0;
      let node: HTMLElement | null = poem;
      while (node && node !== sticky) {
        firstTop += node.offsetTop;
        node = node.offsetParent as HTMLElement | null;
      }
      if (node !== sticky) {
        // Unexpected offsetParent chain — fall back to on-screen rects.
        firstTop = poem.getBoundingClientRect().top - sticky.getBoundingClientRect().top;
      }
      const next: Geometry = {
        vh,
        linePx: poem.offsetHeight / POEM_LINE_UNITS,
        firstTop,
        isMobile: window.innerWidth < 768,
      };
      setGeo((prev) =>
        prev.isMobile === next.isMobile &&
        Math.abs(prev.vh - next.vh) < 0.5 &&
        Math.abs(prev.linePx - next.linePx) < 0.05 &&
        Math.abs(prev.firstTop - next.firstTop) < 0.5
          ? prev
          : next,
      );
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    if (footerRef.current) ro.observe(footerRef.current);
    if (eyebrowRef.current) ro.observe(eyebrowRef.current);
    if (poemRef.current) ro.observe(poemRef.current);
    window.addEventListener("resize", recompute);
    // Saol swapping in changes the poem's metrics — measure again.
    document.fonts?.ready.then(recompute).catch(() => {});
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", recompute);
    };
  }, []);

  // ── Scroll: one rAF-throttled read of the section's position ──────────
  useEffect(() => {
    if (typeof window === "undefined") return;
    const update = () => {
      const el = sectionRef.current;
      if (!el) return;
      const { startPx, enterPx, travelPx } = schedRef.current;
      // Clamp to the animated range so nothing re-renders while the
      // section is far above or below the action.
      const raw = -el.getBoundingClientRect().top;
      const next = Math.min(Math.max(raw, startPx - enterPx - 1), travelPx + 1);
      if (Math.abs(next - scrolledRef.current) < 0.5) return;
      scrolledRef.current = next;
      setScrolledPx(next);
    };

    update();
    let ticking = false;
    const handler = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        update();
        ticking = false;
      });
    };
    window.addEventListener("scroll", handler, { passive: true });
    window.addEventListener("resize", handler);
    return () => {
      window.removeEventListener("scroll", handler);
      window.removeEventListener("resize", handler);
    };
  }, []);

  // Geometry changed (resize, fonts, reduced motion) → the clamp range
  // moved, so re-read the scroll position against the new schedule.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const raw = -el.getBoundingClientRect().top;
    const next = Math.min(Math.max(raw, sched.startPx - sched.enterPx - 1), sched.travelPx + 1);
    scrolledRef.current = next;
    setScrolledPx(next);
  }, [sched.startPx, sched.enterPx, sched.travelPx]);

  const { startPx, endPx, enterPx, travelPx } = sched;

  // ── ENTER ────────────────────────────────────────────────────────────
  const enterT = reduced ? 1 : smooth((scrolledPx - (startPx - enterPx)) / enterPx);
  // Floor the block opacity so the manifesto is *present* (dim) before it
  // fully resolves — no empty white pre-roll between filmstrip and copy.
  const blockOpacity = 0.6 + 0.4 * enterT;
  const blockLift = (1 - enterT) * 8; // px

  // ── READ: reading cursor, in line-units down the poem ────────────────
  const readT = reduced ? 1 : clamp01((scrolledPx - startPx) / (endPx - startPx));
  const cursor = reduced
    ? LAST_UNIT + WINDOW
    : READ_LOOKAHEAD + readT * (LAST_UNIT - READ_LOOKAHEAD);

  return (
    <section
      ref={sectionRef}
      aria-labelledby="evolution-heading"
      className="relative bg-paper text-charcoal"
      style={{ height: `calc(100vh + ${travelPx.toFixed(1)}px)` }}
    >
      <div ref={stickyRef} className="sticky top-0 h-screen w-full flex flex-col">
        {/* Pull manifesto above geometric center — optical center sits ~42%
            from the top, and it closes the gap to the filmstrip tail. */}
        <div className="flex-1 min-h-0 flex items-center w-full">
          <div className="fluid-canvas w-full">
            <div
              className="mx-auto flex flex-col items-center text-center"
              style={{
                maxWidth: "min(54rem, 92vw)",
                opacity: blockOpacity,
                transform: `translateY(${blockLift}px)`,
              }}
            >
              {/* Centered EVOLUTION label with hairline rules on either side */}
              <div
                ref={eyebrowRef}
                className="flex items-center justify-center gap-4 md:gap-5 mb-8 md:mb-8 w-full"
              >
                <div
                  className="h-px flex-1 max-w-[4rem] md:max-w-[6rem] origin-right"
                  style={{ background: "var(--hairline)", transform: `scaleX(${enterT})` }}
                />
                <h2
                  id="evolution-heading"
                  className="font-brand uppercase text-charcoal/85"
                  style={{
                    fontWeight: 400,
                    letterSpacing: "0.42em",
                    fontSize: "clamp(0.65rem, 0.8vw, 0.8rem)",
                  }}
                >
                  Evolution
                </h2>
                <div
                  className="h-px flex-1 max-w-[4rem] md:max-w-[6rem] origin-left"
                  style={{ background: "var(--hairline)", transform: `scaleX(${enterT})` }}
                />
              </div>

              <div
                ref={poemRef}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  width: "100%",
                  // Size against width AND a live JS-measured height cap.
                  // poemMaxPx is derived from real footer + eyebrow heights
                  // each resize, so the 17-line manifesto + 5 stanza breaks
                  // always clear the destination cards on any viewport — no
                  // clipping. Never grows past the original clamp ceiling.
                  ["--line-size" as string]: `min(clamp(0.85rem, 0.6rem + 0.7vw, 1.4rem), ${poemMaxPx}px)`,
                  ["--line-height" as string]: `${LINE_HEIGHT}`,
                  ["--stanza-gap" as string]: `calc(var(--line-size) * var(--line-height) * ${STANZA_GAP_UNITS})`,
                  fontSize: "var(--line-size)",
                  lineHeight: "var(--line-height)",
                  maxWidth: "min(52rem, 86vw)",
                }}
              >
                {LINES.map((line, i) => {
                  const delta = cursor - LINE_UNITS[i];
                  // Read-through accumulation: dim → 1.0 over WINDOW line-units
                  // ahead of the cursor, then locks bright.
                  const raw = delta >= 0 ? 1 : clamp01(1 + delta / WINDOW);
                  const eased = easeOut(raw);
                  const opacity = DIM_OPACITY + (1 - DIM_OPACITY) * eased;
                  const lift = (1 - eased) * REVEAL_LIFT_PX;

                  const isClose = line.emphasis === "closer";
                  const closerTracking = isClose
                    ? `${(0.2 - 0.04 * eased).toFixed(3)}em`
                    : undefined;

                  return (
                    <p
                      key={i}
                      className={cn(
                        "font-brand text-charcoal will-change-[opacity,transform] text-center",
                        isClose && "uppercase",
                      )}
                      style={{
                        fontWeight: 400,
                        fontStyle: isClose ? "normal" : "italic",
                        marginTop: line.stanzaBreak && i > 0 ? "var(--stanza-gap)" : 0,
                        opacity: Number(opacity.toFixed(4)),
                        letterSpacing: closerTracking,
                        transform: `translateY(${lift.toFixed(2)}px)`,
                      }}
                    >
                      {line.text}
                    </p>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Footer (destination cards) — flat. No scroll-driven transition
            here; it would compete with the sticky release and produce a
            visible hitch. Cards are simply present under the manifesto. */}
        {footer && (
          <div ref={footerRef} className="shrink-0 pb-6 md:pb-10 mt-0">
            <div className="fluid-canvas">{footer}</div>
          </div>
        )}
      </div>
    </section>
  );
}
