import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { LiquidGlass } from "@/components/liquid-glass";
import { HeroFilmstrip } from "@/components/home/HeroFilmstrip";
import { SequentialHeroVideo } from "@/components/home/SequentialHeroVideo";
import { EvolutionNarrative } from "@/components/home/EvolutionNarrative";
import { DestinationStack } from "@/components/home/DestinationStack";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Eclectic Hive — Denver Event & Wedding Rentals" },
      {
        name: "description",
        content:
          "Denver's luxury event rental house. Furniture, lighting and tableware for weddings, galas, and brand events — plus design and custom fabrication.",
      },
      {
        name: "keywords",
        content:
          "denver event rentals, denver wedding rentals, colorado event furniture rental, luxury event design denver, wedding furniture rental denver, custom fabrication colorado, event production denver",
      },
      { name: "geo.region", content: "US-CO" },
      { name: "geo.placename", content: "Denver" },
      { property: "og:title", content: "Eclectic Hive — Denver Event Rentals & Luxury Design" },
      {
        property: "og:description",
        content: "Cinematic, art-forward environments for weddings, galas, and corporate events.",
      },
      { property: "og:url", content: "https://eclectichive.com/" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: "https://eclectichive.com/media/home/01-poster.webp" },
      { name: "twitter:image", content: "https://eclectichive.com/media/home/01-poster.webp" },
    ],
    links: [
      { rel: "canonical", href: "https://eclectichive.com/" },
      // Preload the desktop LCP poster (frame 02 — leftmost always-visible
      // frame on md screens) and the mobile LCP poster set. AVIF first; the
      // browser falls back if it can't decode it.
      {
        rel: "preload",
        as: "image",
        href: "/media/home/02-poster.avif",
        media: "(min-width: 768px)",
        type: "image/avif",
        fetchPriority: "high",
      },
      {
        rel: "preload",
        as: "image",
        href: "/media/home/01-poster.avif",
        media: "(max-width: 767px)",
        type: "image/avif",
        fetchPriority: "high",
      },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://eclectichive.com/#org",
              name: "Eclectic Hive",
              url: "https://eclectichive.com/",
              logo: "https://eclectichive.com/favicon.ico",
              email: "info@eclectichive.com",
              areaServed: "Worldwide",
              sameAs: ["https://www.instagram.com/eclectichive/"],
            },
            {
              "@type": "LocalBusiness",
              "@id": "https://eclectichive.com/#business",
              name: "Eclectic Hive",
              url: "https://eclectichive.com/",
              email: "info@eclectichive.com",
              image:
                "https://storage.googleapis.com/gpt-engineer-file-uploads/BmgCc4OLNyNSZ471TxWoDK8we002/social-images/social-1778320784967-Screenshot_2026-05-09_at_3.59.24_AM.webp",
              priceRange: "$$$",
              description:
                "Full-service luxury event design, custom fabrication, and furniture rentals based in Denver, Colorado. Weddings, galas, and brand events.",
              address: {
                "@type": "PostalAddress",
                addressLocality: "Denver",
                addressRegion: "CO",
                addressCountry: "US",
              },
              geo: { "@type": "GeoCoordinates", latitude: 39.7392, longitude: -104.9903 },
              areaServed: [
                { "@type": "City", name: "Denver" },
                { "@type": "City", name: "Boulder" },
                { "@type": "City", name: "Aspen" },
                { "@type": "City", name: "Vail" },
                { "@type": "City", name: "Telluride" },
                { "@type": "State", name: "Colorado" },
              ],
              sameAs: ["https://www.instagram.com/eclectichive/"],
              hasOfferCatalog: {
                "@type": "OfferCatalog",
                name: "Services",
                itemListElement: [
                  { "@type": "Offer", itemOffered: { "@type": "Service", name: "Event Design" } },
                  {
                    "@type": "Offer",
                    itemOffered: { "@type": "Service", name: "Custom Fabrication" },
                  },
                  {
                    "@type": "Offer",
                    itemOffered: { "@type": "Service", name: "Furniture & Decor Rentals" },
                  },
                  {
                    "@type": "Offer",
                    itemOffered: { "@type": "Service", name: "Wedding Production" },
                  },
                ],
              },
            },
          ],
        }),
      },
    ],
  }),
  component: HomePage,
});

const DESTINATIONS = [
  { href: "/atelier", label: "The Design House", title: "Atelier" },
  { href: "/collection", label: "Hive Signature Collection", title: "Collection" },
  { href: "/gallery", label: "Selected Works", title: "Gallery" },
] as const;

function HomePage() {
  // Posters paint instantly now (preloaded AVIF). Start `loaded` true so
  // SSR + first client paint render the hero visible — no opacity-0 flash
  // while we wait a frame to fade in. Filmstrip runs its own reveal.
  const [loaded] = useState(true);

  return (
    <main id="main-content" tabIndex={-1} className="bg-paper">
      {/* Mobile-only full-viewport sequential video reel. Sits behind the fixed transparent nav.
          Wordmark sits inside a frosted glass band (no drop-shadow, no radial vignette) —
          matches the brand baseline ("Amangiri photo + frosted glass band wordmark"). */}
      <section className="md:hidden relative -mt-px">
        <SequentialHeroVideo />
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center px-6"
          style={{
            paddingTop: "env(safe-area-inset-top)",
            paddingBottom: "env(safe-area-inset-bottom)",
            paddingLeft: "max(1.5rem, env(safe-area-inset-left))",
            paddingRight: "max(1.5rem, env(safe-area-inset-right))",
          }}
        >
          <div
            className="relative text-center"
            style={{
              padding: "1.25rem 1.5rem 1.35rem",
              // Frosted band — translucent charcoal wash, hairline border,
              // backdrop blur so the video texture reads through.
              background: "rgba(26,26,26,0.28)",
              backdropFilter: "blur(14px) saturate(1.4)",
              WebkitBackdropFilter: "blur(14px) saturate(1.4)",
              borderTop: "1px solid rgba(245,242,237,0.18)",
              borderBottom: "1px solid rgba(245,242,237,0.18)",
              width: "min(92vw, 32rem)",
            }}
          >
            {/* Wordmark — same lockup as nav/footer: Saol light, wide
                tracking, uppercase. Do not thicken or tighten this; the
                heavy tight cut reads as a different typeface. */}
            <p
              className="font-brand text-cream"
              style={{
                // Saol Display has no 300 upright cut — 400 is the light face.
                fontWeight: 400,
                letterSpacing: "0.16em",
                textIndent: "0.16em",
                fontSize: "clamp(1.6rem, 7.2vw, 2.5rem)",
                lineHeight: 1.12,
                margin: 0,
              }}
            >
              ECLECTIC HIVE
            </p>
            {/* Tagline matches the desktop lockup: Saol italic, mixed case. */}
            <p
              className="mt-3 font-display italic text-cream/80"
              style={{
                fontWeight: 400,
                fontSize: "clamp(0.85rem, 3.6vw, 1.05rem)",
                lineHeight: 1.4,
                letterSpacing: "0.01em",
              }}
            >
              Designing for Weddings, Corporate, &amp; Social Events
            </p>
          </div>
        </div>
      </section>

      {/* ── FOLD 1 — Editorial wordmark ───────────────────────
          Rhythm system (single source of truth, no per-element guesses):
            --fold-unit  : modular spacing unit, scales 16→40px with vw+vh
            --fold-top   : breathing band above wordmark (nav clearance + 4 units)
            --fold-gap   : wordmark→tagline (1 unit)
            --fold-strip : tagline→filmstrip (3 units)
            --fold-tail  : filmstrip→Evolution (6 units)
          Every distance below derives from --fold-unit so the whole fold
          breathes proportionally on any screen — no hardcoded magic numbers.
      */}
      <section
        className="relative"
        style={{
          ["--fold-unit" as string]: "clamp(1rem, 0.6rem + 1.1vw, 2.25rem)",
          ["--fold-top" as string]: "calc(var(--nav-h, 4rem) + var(--fold-unit) * 4)",
          ["--fold-gap" as string]: "calc(var(--fold-unit) * 1)",
          ["--fold-strip" as string]: "calc(var(--fold-unit) * 3)",
          ["--fold-tail" as string]: "calc(var(--fold-unit) * 3)",
        }}
      >
        {/* Heading + tagline on desktop only — mobile uses the sequential reel above */}
        <div className="hidden md:block">
          <div className="fluid-canvas" style={{ paddingTop: "var(--fold-top)" }}>
            <div className="mx-auto" style={{ maxWidth: "min(72rem, 100%)" }}>
              <h1
                className={cn(
                  "text-center font-display text-charcoal transition-[opacity,transform] [letter-spacing:-0.012em]",
                  loaded ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2",
                )}
                style={{
                  // Fluid: anchored at 1600px → ~5.5rem. Locked min/max so
                  // 1280 and 2560 land in the same proportional family.
                  fontSize: "clamp(3.5rem, 1.5rem + 3.2vw, 5.75rem)",
                  lineHeight: 0.95,
                  fontWeight: 600,
                  transitionDuration: "var(--dur-slow)",
                  transitionTimingFunction: "var(--ease-editorial)",
                }}
              >
                ECLECTIC HIVE
              </h1>

              <p
                className={cn(
                  "mx-auto text-center font-display italic text-charcoal/65 transition-all",
                  loaded ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1",
                )}
                style={{
                  marginTop: "var(--fold-gap)",
                  maxWidth: "clamp(28rem, 36vw, 40rem)",
                  fontWeight: 400,
                  fontSize: "clamp(0.95rem, 0.6rem + 0.45vw, 1.15rem)",
                  lineHeight: 1.4,
                  transitionDuration: "var(--dur-med)",
                  transitionTimingFunction: "var(--ease-editorial)",
                  transitionDelay: loaded ? "350ms" : "0ms",
                }}
              >
                Designing for Weddings, Corporate, &amp; Social Events
              </p>
            </div>
          </div>
        </div>

        {/* Filmstrip — desktop renders 5 video frames; mobile renders 5 poster
            tiles. Both routes through the same lightbox. */}
        <div
          className={cn(
            "transition-all",
            "pb-[calc(var(--fold-tail)*0.6)] md:pb-[var(--fold-tail)]",
            loaded ? "opacity-100 translate-y-0" : "opacity-0 translate-y-3",
          )}
          style={{
            paddingTop: "var(--fold-strip)",
            transitionDuration: "var(--dur-med)",
            transitionTimingFunction: "var(--ease-editorial)",
            transitionDelay: loaded ? "200ms" : "0ms",
          }}
        >
          <HeroFilmstrip />
        </div>
      </section>

      {/* ── FOLD 3 — Index-style destinations ─────────────────
          Stacked hairline rows, monograph index feel.
          Each row: number · title · descriptor · arrow.
          Hover shifts the arrow + lifts the row tone, no fills, no rings.
      */}
      <EvolutionNarrative footer={<DestinationStack destinations={DESTINATIONS} />} />

      {/* Keep LiquidGlass referenced to preserve filter prewarm; harmless no-op */}
      <div className="hidden">
        <LiquidGlass>{null}</LiquidGlass>
      </div>
    </main>
  );
}
