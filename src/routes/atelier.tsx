import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { motion, useReducedMotion } from "framer-motion";
import { MediaAperture } from "@/components/media-aperture";
import { AtelierTeam } from "@/components/atelier/team";
import { heroPreloadLink } from "@/components/hero-image";
import { useBalancedColumnWidth } from "@/hooks/use-balanced-column-width";
import { STORAGE_ORIGIN, renderUrl, renderSrcSet } from "@/lib/storage-image";
import {
  galleryProjects,
  GALLERY_EXCLUDE_PLANNERS,
  GALLERY_NDA_PLANNERS,
} from "@/content/gallery-projects";
import { ATELIER_IMAGES, ATELIER_IMAGE_ALT } from "./atelier.images";
import { StaggerHeading } from "@/components/polish/StaggerHeading";
import { ParallaxMedia } from "@/components/polish/ParallaxMedia";

// Slot-mapped images — see ./atelier.images.ts. DO NOT replace these inline;
// edit the constants file so each slot stays bound to the correct asset.
const atelierReplacement = ATELIER_IMAGES.HERO_IMAGE;
const atelierHiveTriptych = ATELIER_IMAGES.HIVE_TRIPTYCH;
const atelierSketchDrape = ATELIER_IMAGES.SKETCH_DRAPE;
const atelierCollage = ATELIER_IMAGES.WORKSHOP_COLLAGE;

// Owner-supplied photos pending — render quiet, intentional waiting state.
function Placeholder({ ratio, label }: { ratio: string; label: string }) {
  return (
    <div
      className="w-full flex items-center justify-center border border-dashed text-[11px] tracking-[0.22em] uppercase text-charcoal/45"
      style={{
        aspectRatio: ratio,
        backgroundColor: "color-mix(in oklab, var(--charcoal) 4%, transparent)",
        borderColor: "color-mix(in oklab, var(--charcoal) 25%, transparent)",
      }}
      role="img"
      aria-label={`Placeholder — ${label}`}
    >
      [{label}]
    </div>
  );
}

// ---------------------------------------------------------------------------
// Atelier by The Hive — operational proof page
//
// Six sections in fixed order:
//   1. Hero
//   2. THE HIVE       (real staff module)
//   3. The Artist's Studio
//   4. Scope + Fabrication (interactive hover reveal — Pass 3)
//   5. Atelier Approach    (scroll-pinned triptych — Pass 3)
//   6. CTA
// ---------------------------------------------------------------------------

const CAPABILITIES = [
  "LOUNGE FURNITURE",
  "BARS + COCKTAIL TABLES",
  "LIGHTING",
  "TABLEWARE",
  "DINING TABLES + CHAIRS",
  "CUSTOM DESIGN + FABRICATION",
  "STAGE DESIGN",
  "DRAPE",
  "ACCENTS + STYLING",
  "PRODUCTION MANAGEMENT",
];

// Mirrors the FAQ block on /contact. Owner-approved copy from contact.tsx —
// kept duplicated for now; lift to a shared module if the lists diverge.
const ATELIER_FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: "SCOPE OF WORK",
    a: "Eclectic Hive is a full-service design house working domestically and internationally. Our team guides the creative direction of each environment through spatial planning, guest experience, materiality, and atmosphere. Every detail is considered through the lens of flow, composition, and overall cohesion of all design elements, from furniture and lighting to tablescapes, drapery, styling, and custom design development. On site execution and installation oversight ensure continuity from concept through realization.",
  },
  {
    q: "INVENTORY + FABRICATION",
    a: "The Hive Signature Collection includes a curated range of furnishings, lighting, textiles, styling objects, dining pieces, surfaces, and large-scale visual elements available through both rental-only and full-service design projects. The collection is designed to support layered, immersive, and highly intentional environments. Customized inventory and fabrication development are approached through concept direction, material exploration, and design execution. Through collaboration with skilled artisan and production partners, custom pieces and spatial elements are developed to align with the overall atmosphere and experience of each project.",
  },
  {
    q: "WORKING WITH OUR TEAM",
    a: "Our process begins with a consultation designed to better understand the vision, scope of work, and priorities of the overall project. After establishing creative alignment and the investment for design & decor, we create a Style Guide that visually summarizes the proposed direction prior to developing the full design plans. Once vision & direction are aligned, the date of your project is confirmed with a deposit and the full development process begins.",
  },
];

// (Removed: per-capability image swap was overengineered. The original
// three-square material board sits below the list as quiet evidence.)

const APPROACH_STEPS = [
  { number: "01", label: "IMAGINED" },
  { number: "02", label: "DESIGNED" },
  { number: "03", label: "REALIZED" },
] as const;

export const Route = createFileRoute("/atelier")({
  head: () => ({
    meta: [
      {
        title: "Event Design & Fabrication — Eclectic Hive Atelier",
      },
      {
        name: "description",
        content:
          "The Atelier is our Denver design house and fabrication studio — concept, design, and build for weddings, galas, and brand environments.",
      },
      {
        property: "og:title",
        content: "Atelier — Event Design & Fabrication, Denver",
      },
      {
        property: "og:description",
        content:
          "Design + fabrication studio for weddings, galas, and brand events. Denver, Colorado.",
      },
      { property: "og:url", content: "https://eclectichive.com/atelier" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:image",
        content: `https://eclectichive.com${atelierReplacement.img.src}`,
      },
      {
        name: "twitter:image",
        content: `https://eclectichive.com${atelierReplacement.img.src}`,
      },
    ],
    links: [
      { rel: "canonical", href: "https://eclectichive.com/atelier" },
      heroPreloadLink(atelierReplacement, "(min-width: 1280px) 55vw, 100vw"),
      ...(STORAGE_ORIGIN
        ? [
            { rel: "preconnect", href: STORAGE_ORIGIN, crossOrigin: "anonymous" as const },
            { rel: "dns-prefetch", href: STORAGE_ORIGIN },
          ]
        : []),
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: ATELIER_FAQ.map((item) => ({
            "@type": "Question",
            name: item.q,
            acceptedAnswer: { "@type": "Answer", text: item.a },
          })),
        }),
      },
    ],
  }),
  component: AtelierPage,
});

function AtelierPage() {
  const reduced = useReducedMotion();
  // --- Fabrication list hover ---------------------------------------------
  const [fabHover, setFabHover] = useState<number | null>(null);

  // --- Hero column balancing ---------------------------------------------
  // Measure headline's actual rendered width (CSS clamp() means computed px
  // changes with viewport — cheaper to read once than to recompute via JS).
  // Then use pretext to find the smallest column width where the body wraps
  // into exactly 2 lines. Final column = max(headline, body-2-line).
  const headlineRef = useRef<HTMLHeadingElement | null>(null);
  const [headlineW, setHeadlineW] = useState<number>(0);
  useEffect(() => {
    const el = headlineRef.current;
    if (!el) return;
    // Headline width is driven by viewport (clamp() font-size) — measure on
    // mount + window resize. Avoid ResizeObserver here: the measured width
    // feeds setHeadlineW → re-render → wrapper width changes → headline
    // re-measures, which loops indefinitely ("ResizeObserver loop completed
    // with undelivered notifications").
    let rafId = 0;
    const measure = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setHeadlineW(el.getBoundingClientRect().width);
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", measure);
    };
  }, []);

  const HERO_BODY =
    "The Atelier is where design authorship, material exploration, and fabrication converge — through process & intention.";
  const balancedW = useBalancedColumnWidth({
    bodyText: HERO_BODY,
    bodyFontPx: 12,
    bodyFontFamily: "Inter",
    bodyFontWeight: 400,
    // tracking-[0.18em] @ 12px = 2.16px. Required — pretext otherwise
    // under-measures and the line count it predicts won't match the browser.
    bodyLetterSpacingPx: 2.16,
    bodyTargetLines: 2,
    headlineWidth: headlineW,
  });

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen bg-cream text-charcoal pb-32"
      style={{
        paddingTop: "var(--nav-h)",
        // Atelier reads narrower than home — pin the canvas to 1400 here so
        // the editorial column doesn't blow out on ultrawides. Sections
        // inherit via .fluid-canvas.
        ["--canvas-max" as string]: "1400px",
        // Shared section rhythm — every Section spaces itself off this.
        ["--section-gap" as string]: "clamp(3rem, 1rem + 6vw, 8rem)",
      }}
    >
      <style>{`
        @keyframes atelier-hero-reveal {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .atelier-hero-reveal {
          opacity: 0;
          animation: atelier-hero-reveal 280ms ease-out forwards;
          animation-delay: 0ms !important;
        }
        @media (prefers-reduced-motion: reduce) {
          .atelier-hero-reveal { animation-duration: 1ms; }
        }
      `}</style>
      {/* 1 + 2. HERO + THE HIVE — sticky/fluid pattern (mem://design/sticky-fluid-canvas).
          Left col pins on xl+ while the right column (hero image stacked over
          the team grid) scrolls past. Below xl, stacks normally. */}
      <section
        style={{
          paddingTop: "clamp(1.5rem, 1rem + 1.5vw, 3rem)",
          paddingBottom: "clamp(2rem, 1rem + 2vw, 4rem)",
        }}
      >
        <div className="atelier-hero-grid fluid-canvas">
          {/* Sticky anchor — eyebrow + headline + body manifesto */}
          <div className="atelier-hero-copy flex flex-col py-2 md:py-4">
            <p className="atelier-hero-reveal text-[11px] uppercase tracking-[0.22em] text-charcoal/50">
              ATELIER BY THE HIVE
            </p>
            <div
              className="mt-8 min-w-0"
              style={{
                // min() clamps the typographic width to the container so the
                // grid track can never be pushed past the viewport on mobile.
                width: balancedW ? `min(${balancedW}px, 100%)` : "fit-content",
                maxWidth: "100%",
              }}
            >
              <div
                ref={headlineRef as unknown as React.RefObject<HTMLDivElement>}
                style={{ width: "fit-content" }}
              >
                <StaggerHeading
                  as="h1"
                  lines={["IMAGINED. ", "DESIGNED. ", "REALIZED."]}
                  className="page-title text-charcoal"
                  style={{
                    fontSize: "clamp(3.25rem, 8vw, 6rem)",
                    lineHeight: 1,
                    width: "fit-content",
                  }}
                  delay={0.08}
                />
              </div>
              <p
                className="atelier-hero-reveal mt-8 text-[12px] uppercase tracking-[0.18em] text-charcoal/70"
                style={{
                  animationDelay: "160ms",
                  lineHeight: 1.8,
                }}
              >
                The Atelier is where design authorship, material exploration, and fabrication
                converge — through process &amp; intention.
              </p>
            </div>
          </div>

          {/* Right column — hero image. Sized to its 4:5 intrinsic ratio so
              the column doesn't reserve a half-screen of empty air below the
              image (which is what made the page feel slow). The sticky-left
              column still holds because it's shorter than a single viewport. */}
          <div className="atelier-hero-media flex flex-col justify-start">
            <ParallaxMedia depth="md" className="mx-auto w-full max-w-[42rem]">
              <MediaAperture
                ratio="4/5"
                picture={atelierReplacement}
                alt={ATELIER_IMAGE_ALT.HERO_IMAGE}
                sizes="(min-width: 1280px) 55vw, 100vw"
                lazy={false}
                fetchPriority="high"
              />
            </ParallaxMedia>
          </div>
        </div>
      </section>

      {/* 2. THE HIVE — centered, full-viewport staff spread. */}
      <section className="py-[var(--section-gap)]">
        <div className="fluid-canvas w-full">
          <div className="border-t pt-10" style={{ borderColor: "var(--archive-rule)" }}>
            <p className="text-center text-[11px] uppercase tracking-[0.22em] text-charcoal/50 mb-10">
              <span className="tabular-nums">02</span> — THE HIVE
            </p>
            <AtelierTeam />
          </div>
        </div>
      </section>

      {/* 3. L'ATELIER — triptych above, then collage + sketch drape side by side (swapped) */}
      <Section eyebrow="L'ATELIER" index={3}>
        {/* Triptych is a 3:1 horizontal — readable on tablet+. Below sm we
            relax to 5:3 so the three sub-frames are tall enough to read. */}
        <div className="mt-4 [&_figure]:[aspect-ratio:2/1_!important] sm:[&_figure]:[aspect-ratio:3/1_!important]">
          <MediaAperture
            ratio="3/1"
            picture={atelierHiveTriptych}
            alt={ATELIER_IMAGE_ALT.HIVE_TRIPTYCH}
            sizes="100vw"
            prefetchMargin="1600px"
          />
        </div>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
          <MediaAperture
            ratio="4/5"
            picture={atelierSketchDrape}
            alt={ATELIER_IMAGE_ALT.SKETCH_DRAPE}
            sizes="(min-width: 768px) 45vw, 100vw"
            prefetchMargin="1600px"
          />
          <MediaAperture
            ratio="4/5"
            picture={atelierCollage}
            alt={ATELIER_IMAGE_ALT.WORKSHOP_COLLAGE}
            sizes="(min-width: 768px) 45vw, 100vw"
            prefetchMargin="1600px"
          />
        </div>
      </Section>

      {/* 4. ATELIER APPROACH — staggered scroll reveal */}
      <Section eyebrow="ATELIER APPROACH" index={4}>
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
          style={{ gap: "clamp(2rem, 1rem + 2.5vw, 3rem)" }}
        >
          {APPROACH_STEPS.map((step, i) => (
            <motion.div
              key={step.number}
              initial={reduced ? false : { opacity: 0, y: 32 }}
              whileInView={reduced ? undefined : { opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-10%" }}
              transition={{ duration: 0.8, delay: i * 0.18, ease: [0.22, 1, 0.36, 1] }}
            >
              <p
                className="font-display text-charcoal/45 tabular-nums border-t pt-6"
                style={{
                  borderColor: "var(--archive-rule)",
                  fontSize: "clamp(1.25rem, 0.9rem + 0.5vw, 1.625rem)",
                }}
              >
                {step.number}
              </p>
              <h3
                className="mt-3 font-display uppercase"
                style={{
                  fontSize: "clamp(1.5rem, 1rem + 0.9vw, 2.125rem)",
                  letterSpacing: "0.04em",
                }}
              >
                {step.label}
              </h3>
            </motion.div>
          ))}
        </div>
      </Section>

      {/* 5a. IN PARTNERSHIP WITH — planner rolodex (derived from gallery data) */}
      <PartnerRolodex />

      {/* 5b. WORKING WITH THE ATELIER — FAQ accordion */}
      <Section id="working-with-the-hive" eyebrow="WORKING WITH THE ATELIER" index={6}>
        <div>
          <h2 className="sr-only">WORKING WITH THE ATELIER</h2>
          <ul className="mt-8 divide-y max-w-3xl" style={{ borderColor: "var(--archive-rule)" }}>
            {ATELIER_FAQ.map((item) => (
              <li
                key={item.q}
                className="border-t first:border-t-0"
                style={{ borderColor: "var(--archive-rule)" }}
              >
                <details className="group">
                  <summary className="flex items-baseline justify-between gap-4 py-4 cursor-pointer list-none focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream">
                    <span className="text-[12px] uppercase tracking-[0.18em]">{item.q}</span>
                    <span
                      aria-hidden
                      className="text-charcoal/45 text-lg transition-transform group-open:rotate-45 select-none"
                    >
                      +
                    </span>
                  </summary>
                  <p className="pb-5 max-w-2xl text-[13px] tracking-[0.06em] leading-[1.7] text-charcoal/75">
                    {item.a}
                  </p>
                </details>
              </li>
            ))}
          </ul>
        </div>
      </Section>

      {/* 6. CTA */}
      <section style={{ marginTop: "var(--section-gap)" }}>
        <div className="fluid-canvas">
          <div className="border-t pt-12" style={{ borderColor: "var(--archive-rule)" }}>
            <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/50">
              <span className="tabular-nums">07</span> — BEGIN
            </p>
            <StaggerHeading
              as="h2"
              text="BRING A PROJECT TO THE ATELIER."
              mode="words"
              className="mt-4 font-display uppercase max-w-2xl"
              style={{
                fontSize: "clamp(2rem, 1rem + 2.5vw, 3.5rem)",
                lineHeight: 1.05,
                letterSpacing: "0.04em",
              }}
            />
            <Link
              to="/contact"
              className="mt-8 inline-block text-[12px] uppercase tracking-[0.18em] border border-charcoal px-6 py-3 hover:bg-charcoal hover:text-cream transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
            >
              START A CONVERSATION
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}

function Section({
  eyebrow,
  index,
  children,
  id,
}: {
  eyebrow?: string;
  index?: number;
  children: React.ReactNode;
  id?: string;
}) {
  const reduced = useReducedMotion();
  const counter = typeof index === "number" ? String(index).padStart(2, "0") : null;
  return (
    <section id={id} style={{ marginTop: "var(--section-gap)" }}>
      <div className="fluid-canvas">
        <motion.div
          className="border-t pt-12"
          style={{ borderColor: "var(--archive-rule)" }}
          initial={reduced ? false : { opacity: 0, y: 24 }}
          whileInView={reduced ? undefined : { opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-12%" }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        >
          {eyebrow ? (
            <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/50 mb-8">
              {counter ? (
                <>
                  <span className="tabular-nums">{counter}</span> — {eyebrow}
                </>
              ) : (
                eyebrow
              )}
            </p>
          ) : null}
          {children}
        </motion.div>
      </div>
    </section>
  );
}

// Derived from gallery-projects.ts: unique planners, excluding NDA + hard-excluded.
// Stays in sync with the gallery — no separate list to maintain.
function PartnerRolodex() {
  const partners = useMemo(() => {
    const excluded = new Set<string>([
      ...GALLERY_EXCLUDE_PLANNERS.map((p) => p.toUpperCase()),
      ...GALLERY_NDA_PLANNERS.map((p) => p.toUpperCase()),
    ]);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const p of galleryProjects) {
      const name = p.planner.trim().toUpperCase();
      if (!name || seen.has(name)) continue;
      if ([...excluded].some((ex) => name.includes(ex))) continue;
      seen.add(name);
      out.push(name);
    }
    return out.sort((a, b) => a.localeCompare(b));
  }, []);

  if (partners.length === 0) return null;

  return (
    <Section eyebrow="IN PARTNERSHIP WITH">
      <div
        className="group relative -mx-6 overflow-hidden md:-mx-12"
        aria-label="Planner partners"
        style={{
          maskImage: "linear-gradient(to right, transparent, black 8%, black 92%, transparent)",
          WebkitMaskImage:
            "linear-gradient(to right, transparent, black 8%, black 92%, transparent)",
        }}
      >
        <div className="flex w-max animate-[partner-marquee_60s_linear_infinite] group-hover:[animation-play-state:paused] motion-reduce:animate-none">
          {[0, 1].map((dup) => (
            <ul
              key={dup}
              aria-hidden={dup === 1}
              className="flex shrink-0 items-center gap-x-10 pr-10 text-[11px] uppercase tracking-[0.32em] text-charcoal/70"
            >
              {partners.map((name) => (
                <li key={`${dup}-${name}`} className="flex items-center gap-x-10 whitespace-nowrap">
                  <span>{name}</span>
                  <span aria-hidden className="text-charcoal/25">
                    ·
                  </span>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
      <style>{`
        @keyframes partner-marquee {
          from { transform: translateX(0); }
          to { transform: translateX(-50%); }
        }
      `}</style>
    </Section>
  );
}
