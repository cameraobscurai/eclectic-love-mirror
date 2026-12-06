import { useState, useEffect, useRef, useCallback } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { cn } from "@/lib/utils";
import { acquireScrollLock } from "@/lib/scroll-lock";
import { PARENT_ORDER, PARENT_LABELS } from "@/lib/collection-parents";
import { warmImages } from "@/lib/preload-route-images";
import { teamPhotoUrl, renderUrl } from "@/lib/storage-image";

// Brand signature per the deck: "ATELIER *by* THE HIVE" — lowercase italic
// "by" set in Saol Display between caps. Render as JSX so the italic survives
// the site-wide ALL-CAPS rule (CSS `text-transform: uppercase` would kill it).
const NAV_LINKS = [
  {
    href: "/atelier",
    label: "ATELIER BY THE HIVE",
    render: (
      <>
        ATELIER{" "}
        <span
          className="font-display italic font-light normal-case lowercase"
          style={{
            // Saol italic needs room — bump 1.35× and pull tracking back to 0,
            // matching the deck's signature lockup.
            fontSize: "1.35em",
            letterSpacing: "0",
            margin: "0 0.08em",
            verticalAlign: "baseline",
          }}
        >
          by
        </span>{" "}
        THE HIVE
      </>
    ),
  },
  { href: "/collection", label: "HIVE SIGNATURE COLLECTION", render: "HIVE SIGNATURE COLLECTION" },
  { href: "/gallery", label: "THE GALLERY", render: "THE GALLERY" },
  { href: "/stylebrief", label: "THE STUDIO", render: "THE STUDIO" },
  { href: "/contact", label: "CONTACT", render: "CONTACT" },
] as const;

// Pages with a light hero where the nav must invert to charcoal text.
// Collection is intentionally pure white (auction-house archive); cream-hero
// pages get cream nav, white archive gets white. Gallery is intentionally
// DARK (cinematic exhibition page) — it stays out of LIGHT_BG_PAGES so the
// nav renders cream-on-charcoal there.
const LIGHT_BG_PAGES = ["/", "/atelier", "/collection", "/contact", "/privacy"];

const WHITE_BG_PAGES = ["/", "/collection"];

// Prefix matches for entire route trees (e.g. all /studio/* pages share a light bg)
const LIGHT_BG_PREFIXES = ["/stylebrief", "/collection/"];
const WHITE_BG_PREFIXES = ["/stylebrief", "/collection/"];

export function Navigation() {
  const [isOpen, setIsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const pathname = location.pathname;
  const burgerRef = useRef<HTMLButtonElement>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const lastScrollY = useRef(0);

  // Reactively expose the rendered nav height as `--nav-h` on :root so route
  // <main> wrappers (and the gallery masthead height clamp) can offset
  // correctly. The nav shrinks on scroll (py-6→py-4) so a hardcoded value
  // would always be wrong on at least one state.
  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const apply = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) document.documentElement.style.setProperty("--nav-h", `${h}px`);
    };
    apply();
    // rAF-debounce: writing --nav-h on :root can re-trigger layout on the
    // observed element within the same frame, producing "ResizeObserver loop
    // completed with undelivered notifications". Defer the write by a frame.
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        apply();
      });
    });
    ro.observe(el);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const matchesPrefix = (p: string) => {
    const bare = p.endsWith("/") ? p.slice(0, -1) : p;
    return pathname === bare || pathname.startsWith(bare + "/");
  };
  const isLightPage = LIGHT_BG_PAGES.includes(pathname) || LIGHT_BG_PREFIXES.some(matchesPrefix);
  const isWhitePage = WHITE_BG_PAGES.includes(pathname) || WHITE_BG_PREFIXES.some(matchesPrefix);

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(docHeight > 0 ? Math.min(100, (y / docHeight) * 100) : 0);
      setScrolled(y > 40);
      if (y > lastScrollY.current && y > 200) setHidden(true);
      else setHidden(false);
      lastScrollY.current = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Lock body scroll while the mobile menu is open. Goes through the shared
  // ref-counted lock so it can't fight Quick View / lightbox locks on close.
  useEffect(() => {
    if (!isOpen) return undefined;
    const release = acquireScrollLock();
    return release;
  }, [isOpen]);

  useEffect(() => {
    setIsOpen(false);
    setDropdownOpen(false);
  }, [pathname, location.search]);

  // Touch / outside-click handler so the desktop dropdown also works on iOS
  // Safari and touch laptops (where :hover never persists on a non-anchor).
  useEffect(() => {
    if (!dropdownOpen) return;
    const close = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("touchstart", close, { passive: true });
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("touchstart", close);
    };
  }, [dropdownOpen]);

  // Hover/focus warmup for the Atelier route. Fires once per session — the
  // hero + first row of THE HIVE portraits start downloading the moment a
  // user shows intent (hover, touch, focus), so by the time hydration runs
  // on /atelier the images are either decoded or in-flight.
  const warmAtelier = useCallback(() => {
    warmImages([
      // Hero — render via Supabase image transform sized to the 40vw column.
      // (The hero asset itself is a bundled Vite asset preloaded via
      // heroPreloadLink in the route head — this entry covers the
      // first-row portraits which are remote.)
      ...["Jill.jpg", "Annie.jpg", "Amanda.jpg", "Erin.jpg"].map((f) =>
        renderUrl(teamPhotoUrl(f), { width: 720, quality: 70 }),
      ),
    ]);
  }, []);

  return (
    <>
      <header
        ref={headerRef}
        className={cn(
          "fixed top-0 left-0 right-0 z-50 transition-all duration-500",
          // Glass frost on every state — keeps the bar legible against the
          // home photo (which previously rendered the nav invisible) while
          // staying consistent with the hero wordmark band.
          "backdrop-blur-md backdrop-saturate-150",
          "border-b",
          scrolled
            ? isWhitePage
              ? "bg-white/85 border-charcoal/10"
              : isLightPage
                ? "bg-cream/85 border-charcoal/10"
                : "bg-charcoal/70 border-cream/10"
            : isWhitePage
              ? "bg-white/65 border-charcoal/10"
              : isLightPage
                ? "bg-cream/65 border-charcoal/10"
                : "bg-charcoal/30 border-cream/15",
          hidden && !isOpen ? "-translate-y-full" : "translate-y-0",
        )}
        style={{
          WebkitBackdropFilter: "blur(14px) saturate(1.5)",
        }}
      >
        <nav
          aria-label="Primary navigation"
          className={cn(
            "flex items-center justify-between px-6 lg:px-12 transition-all duration-300",
            scrolled ? "py-3 lg:py-3.5" : "py-4 lg:py-5",
          )}
        >
          <Link to="/" preload="intent" className="relative" aria-label="ECLECTIC HIVE — home">
            <span
              className={cn(
                "font-brand text-[0.7rem] lg:text-[0.78rem] tracking-[0.2em] uppercase transition-colors duration-300",
                scrolled
                  ? isLightPage
                    ? "text-charcoal"
                    : "text-white"
                  : isLightPage
                    ? "text-charcoal"
                    : "text-white",
              )}
              /* Saol Display has no 300 upright cut — 400 is the light face. */
              style={{ fontWeight: 400 }}
            >
              ECLECTIC HIVE
            </span>
          </Link>

          <div className="hidden lg:flex items-center gap-5 xl:gap-10">
            {NAV_LINKS.map((link) => {
              const active = pathname === link.href;
              const dark = !isLightPage;
              const isCollection = link.href === "/collection";
              const isAtelier = link.href === "/atelier";
              const warmHandlers = isAtelier
                ? { onMouseEnter: warmAtelier, onFocus: warmAtelier, onTouchStart: warmAtelier }
                : {};
              return (
                <div
                  key={link.href}
                  ref={isCollection ? dropdownRef : undefined}
                  className="relative group/navitem"
                  onMouseEnter={isCollection ? () => setDropdownOpen(true) : undefined}
                  onMouseLeave={isCollection ? () => setDropdownOpen(false) : undefined}
                >
                  <Link
                    to={link.href}
                    preload="intent"
                    {...warmHandlers}
                    aria-current={active ? "page" : undefined}
                    {...(isCollection
                      ? {
                          "aria-haspopup": "menu" as const,
                          "aria-expanded": dropdownOpen,
                        }
                      : {})}
                    onClick={
                      isCollection
                        ? (e) => {
                            // Touch devices: first tap opens dropdown instead of
                            // navigating, so users can pick a subcategory.
                            if (
                              !dropdownOpen &&
                              typeof window !== "undefined" &&
                              window.matchMedia("(hover: none)").matches
                            ) {
                              e.preventDefault();
                              setDropdownOpen(true);
                            } else {
                              setDropdownOpen(false);
                            }
                          }
                        : undefined
                    }
                    className={cn(
                      "relative group text-[11px] xl:text-[12px] tracking-[0.3em] uppercase font-light transition-colors duration-300",
                      dark
                        ? active
                          ? "text-white"
                          : "text-white/85 hover:text-white"
                        : active
                          ? "text-charcoal"
                          : "text-charcoal/70 hover:text-charcoal",
                    )}
                    style={{ fontWeight: 300 }}
                  >
                    {link.render}
                    <span
                      className={cn(
                        "absolute -bottom-1 left-0 w-full h-px origin-left transition-transform duration-300",
                        dark ? "bg-cream/50" : "bg-charcoal/50",
                        active ? "scale-x-100" : "scale-x-0 group-hover:scale-x-100",
                      )}
                    />
                  </Link>
                  {isCollection && (
                    <div
                      className={cn(
                        "absolute left-1/2 -translate-x-1/2 top-full pt-4 transition-opacity duration-200 z-50",
                        "focus-within:opacity-100 focus-within:visible",
                        dropdownOpen ? "opacity-100 visible" : "opacity-0 invisible",
                      )}
                    >
                      <ul
                        className="bg-white border border-charcoal/10 shadow-xl py-2 min-w-[220px]"
                        role="menu"
                      >
                        {PARENT_ORDER.map((pid) => (
                          <li key={pid} role="none">
                            <Link
                              to="/collection"
                              search={{
                                group: pid,
                                subcategory: "all",
                                q: "",
                                sort: "type",
                                layout: "grid",
                                view: "",
                              }}
                              preload="intent"
                              role="menuitem"
                              onClick={(e) => {
                                setDropdownOpen(false);
                                // Remove focus so the focus-within state doesn't keep the
                                // dropdown visible after a menu item is selected.
                                e.currentTarget.blur();
                              }}
                              className="block px-5 py-3 text-[10px] tracking-[0.24em] uppercase text-charcoal/70 hover:text-charcoal hover:bg-charcoal/[0.03] whitespace-nowrap transition-colors duration-150"
                            >
                              {PARENT_LABELS[pid]}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button
            ref={burgerRef}
            onClick={() => setIsOpen((o) => !o)}
            className="lg:hidden flex flex-col justify-center items-center w-11 h-11 -mr-2"
            aria-label={isOpen ? "Close menu" : "Open menu"}
            aria-expanded={isOpen}
          >
            <span
              className={cn(
                "w-6 h-px transition-all duration-300",
                isLightPage ? "bg-charcoal" : "bg-cream",
                isOpen ? "rotate-45 translate-y-px" : "-translate-y-1",
              )}
            />
            <span
              className={cn(
                "w-6 h-px transition-all duration-300",
                isLightPage ? "bg-charcoal" : "bg-cream",
                isOpen ? "-rotate-45" : "translate-y-1",
              )}
            />
          </button>
        </nav>

        <div
          className={cn(
            "absolute bottom-0 left-0 right-0 h-px",
            scrolled || !isLightPage ? "bg-cream/5" : "bg-charcoal/10",
          )}
          aria-hidden
        >
          <div className="h-full bg-sand" style={{ width: `${progress}%` }} />
        </div>
      </header>

      <div
        role={isOpen ? "dialog" : undefined}
        aria-modal={isOpen ? true : undefined}
        aria-label="Navigation menu"
        aria-hidden={!isOpen}
        // `inert` while closed: without it the hidden menu's links stay in the
        // tab order, so keyboard users tab into an invisible dialog
        // (axe `aria-hidden-focus`, serious).
        inert={!isOpen}
        onKeyDown={(e) => {
          if (e.key === "Escape") setIsOpen(false);
        }}
        className={cn(
          "fixed inset-0 z-40 bg-charcoal transition-all duration-700 ease-out",
          isOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none",
        )}
        style={{ overscrollBehavior: "contain" }}
      >
        <div
          className="flex flex-col h-[100dvh] pt-24 px-6 pb-12"
          style={{ paddingBottom: "calc(3rem + env(safe-area-inset-bottom))" }}
        >
          <nav aria-label="Mobile navigation" className="flex-1 flex flex-col justify-center">
            <Link
              to="/"
              preload="intent"
              aria-current={pathname === "/" ? "page" : undefined}
              className="py-4 min-h-[44px] flex items-center"
            >
              <span className="text-cream font-display text-[5.5vw] sm:text-3xl md:text-4xl tracking-[0.03em] uppercase font-normal hover:text-sand transition-colors">
                Home
              </span>
            </Link>
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                to={link.href}
                preload="intent"
                aria-current={pathname === link.href ? "page" : undefined}
                {...(link.href === "/atelier"
                  ? { onTouchStart: warmAtelier, onFocus: warmAtelier }
                  : {})}
                className="py-4 min-h-[44px] flex items-center"
              >
                <span
                  className={cn(
                    "font-display text-[5.5vw] sm:text-3xl md:text-4xl tracking-[0.03em] uppercase font-normal transition-colors",
                    pathname === link.href ? "text-cream" : "text-cream/70 hover:text-cream",
                  )}
                >
                  {link.render}
                </span>
              </Link>
            ))}
          </nav>
          <div className="pt-8 border-t border-cream/10">
            <p className="text-cream/40 text-sm">Denver, Colorado</p>
            <a
              href="mailto:info@eclectichive.com"
              className="text-cream/60 text-sm hover:text-cream transition-colors"
            >
              info@eclectichive.com
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
