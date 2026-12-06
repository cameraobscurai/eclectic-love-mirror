import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useInquiry } from "@/hooks/use-inquiry";
import { indexInquiryProducts } from "@/lib/catalog-selection";
import { withCdnWidth } from "@/lib/image-url";
import { useNearViewport } from "@/hooks/useNearViewport";
import { analytics } from "@/lib/analytics";
import { getCollectionCatalog } from "@/lib/phase3-catalog";

// ---------------------------------------------------------------------------
// Contact — one editorial intake form (no wizard, no steppers).
//
// Visible sections, all in one scroll:
//   1. YOUR INFORMATION       (name, email, phone, planner/direct client)
//   2. EVENT DETAILS          (event type, service type, date, budget)
//   3. VISION + SELECTED PIECES (selected from Collection, then vision)
//
// Data contract preserved from the prior wizard:
//   • All fields above survive into the inquiry payload.
//   • Selected Collection item ids come from ?items=… (Inquiry tray handoff)
//     and from the local useInquiry store, merged + deduped.
//   • Honeypot + simple client-side rate limit.
//   • Backend table: public.inquiries (anon insert allowed by RLS).
//     Structured payload is serialized into `message`, with the first
//     selected item id stored on `item_id`.
//   • Success state clears the inquiry store. Failure surfaces hello@…
// ---------------------------------------------------------------------------

// FAQ items removed from view for now.

const SCOPE_OPTIONS = [
  "Full-service design + production",
  "Design + fabrication",
  "Rental from Collection",
  "Not sure yet",
] as const;
const BUDGET_RANGES = [
  "Under $25k",
  "$25k – $75k",
  "$75k – $150k",
  "$150k – $300k",
  "$300k+",
  "Not sure yet",
] as const;

export const SUPPORT_EMAIL = "info@eclectichive.com";
const RATE_LIMIT_KEY = "hive.contact.lastSubmitAt.v1";
const RATE_LIMIT_MS = 30_000;

export const Route = createFileRoute("/contact")({
  head: () => ({
    meta: [
      { title: "Inquire — Denver Event Rentals & Design | Eclectic Hive" },
      {
        name: "description",
        content:
          "Plan your wedding, gala, or brand event with Eclectic Hive — Denver's luxury event design and rental studio. Tell us about your project.",
      },
      { property: "og:title", content: "Inquire — Eclectic Hive, Denver" },
      { property: "og:description", content: `Denver event design + rentals · ${SUPPORT_EMAIL}` },
      { property: "og:url", content: "https://eclectichive.com/contact" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: "https://eclectichive.com/media/home/01-poster.webp" },
      { name: "twitter:image", content: "https://eclectichive.com/media/home/01-poster.webp" },
    ],
    links: [{ rel: "canonical", href: "https://eclectichive.com/contact" }],
  }),
  component: ContactPage,
});

interface SelectedPiece {
  id: string;
  title: string;
  category: string | null;
  image: string | null;
}

function ContactPage() {
  const { ref: videoFrameRef, near: videoNear } = useNearViewport<HTMLDivElement>();
  const [desktopVideo, setDesktopVideo] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setDesktopVideo(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  const { ids: storeIds, clear: clearInquiry, remove: removeFromInquiry } = useInquiry();

  // Merge URL ?items=… with local inquiry store. URL wins for ordering.
  // Read URL only after mount to avoid SSR/client hydration mismatch (#418).
  const [urlIds, setUrlIds] = useState<string[]>([]);
  const [urlSubject, setUrlSubject] = useState<string>("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("items") ?? "";
    setUrlIds(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
    setUrlSubject((params.get("subject") ?? "").slice(0, 250));
  }, []);
  const initialIds = useMemo(
    () => [...urlIds, ...storeIds.filter((id) => !urlIds.includes(id))],
    [urlIds, storeIds],
  );

  const [pieces, setPieces] = useState<SelectedPiece[]>([]);
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [selectionStatus, setSelectionStatus] = useState<"idle" | "loading" | "ready" | "error">(
    "idle",
  );
  const [fetchNonce, setFetchNonce] = useState(0);

  // Hydrate selection from the baked catalog (rms_id is the identity used
  // by the Collection page and useInquiry). No DB roundtrip needed — the
  // catalog ships with the bundle and is the source of truth for what the
  // visitor saw on the public site.
  useEffect(() => {
    let cancelled = false;
    if (initialIds.length === 0) {
      setPieces([]);
      setSelectionStatus("idle");
      return;
    }
    setSelectionStatus("loading");
    (async () => {
      try {
        const catalog = await getCollectionCatalog();
        if (cancelled) return;
        const byId = indexInquiryProducts(catalog.products);
        const resolved: SelectedPiece[] = initialIds
          .map((id) => {
            const p = byId.get(id);
            if (!p) return null;
            return {
              id: String(p.id),
              title: p.title,
              category: p.displayCategory ?? null,
              image: p.primaryImage?.url ?? null,
            } as SelectedPiece;
          })
          .filter((x): x is SelectedPiece => Boolean(x));
        setPieces(resolved);
        setSelectionStatus("ready");
      } catch {
        if (cancelled) return;
        setPieces([]);
        setSelectionStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialIds, fetchNonce]);

  const piecesById = useMemo(() => new Map(pieces.map((p) => [p.id, p])), [pieces]);
  const effectiveIds = useMemo(
    () => initialIds.filter((id) => !removedIds.has(id)),
    [initialIds, removedIds],
  );
  // Ids the user expects to see, but the catalog couldn't resolve. Surfaces
  // as a blocker on the form so we never silently submit phantom items.
  const unresolvedIds = useMemo(
    () => (selectionStatus === "ready" ? effectiveIds.filter((id) => !piecesById.has(id)) : []),
    [effectiveIds, piecesById, selectionStatus],
  );
  const retryFetch = () => setFetchNonce((n) => n + 1);

  // Form state — owner-defined fields
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [projectDate, setProjectDate] = useState("");
  const [budget, setBudget] = useState<string>("");
  const [scope, setScope] = useState<string>("");
  const [vision, setVision] = useState("");
  const honeypotRef = useRef<HTMLInputElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [submittedCount, setSubmittedCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  function removePiece(id: string) {
    setRemovedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    // Keep the global tray in sync — without this, the floating InquiryTray
    // still shows the piece the user just removed from the contact form.
    removeFromInquiry(id);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    // Honeypot
    if (honeypotRef.current && honeypotRef.current.value.trim() !== "") {
      setSuccess(true); // silent accept
      return;
    }

    // Hydration guard — defense in depth (button is also disabled)
    if (selectionStatus === "loading") {
      setErrorMsg("Loading your selected items — one moment.");
      return;
    }

    // Required fields
    if (!name.trim() || !email.trim() || !vision.trim()) {
      setErrorMsg("Please add your name, email, and a short note about your vision.");
      return;
    }

    // Email format — server validates again with zod, but catching it here
    // saves a round trip and gives the user an immediate, specific error.
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!EMAIL_RE.test(email.trim())) {
      setErrorMsg("That email doesn't look right — please double-check it.");
      return;
    }

    // Rate limit
    if (typeof window !== "undefined") {
      const last = Number(window.localStorage.getItem(RATE_LIMIT_KEY) ?? 0);
      if (Date.now() - last < RATE_LIMIT_MS) {
        setErrorMsg(
          "Just received your last style brief request — please wait a moment before sending another.",
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const generatedSubject = [scope || "Style Brief Request", projectDate]
        .filter(Boolean)
        .join(" · ");
      const subject = urlSubject || generatedSubject;

      const selectedLines = effectiveIds.map((id) => {
        const p = piecesById.get(id);
        if (p) {
          return `• ${p.title}${p.category ? ` (${p.category})` : ""} [${p.id}]`;
        }
        return `• Item [${id}]`;
      });

      const messageLines = [
        `From: ${name} <${email}>${phone ? ` · ${phone}` : ""}`,
        "",
        "— Project details —",
        projectDate ? `Project date: ${projectDate}` : null,
        budget ? `Budget: ${budget}` : null,
        scope ? `Scope of work: ${scope}` : null,
        "",
        "— Vision / wish list —",
        vision.trim(),
        "",
        effectiveIds.length > 0 ? "— Selected from Collection —" : null,
        ...selectedLines,
      ].filter((l): l is string => l !== null);

      // Frozen-at-submit snapshot. Even if catalog rebinds an image tomorrow,
      // the admin inbox always renders what the customer actually saw.
      //
      // RLS WITH CHECK caps item_snapshots at 16,000 bytes. A 50-item selection
      // with long titles + CDN URLs blows past that and the insert is rejected.
      // We build the full snapshot first; if it would exceed the cap we strip
      // image_url (the heaviest field — admin can re-resolve from rms_id),
      // then truncate titles as a last resort.
      type Snap = {
        rms_id: string;
        title: string;
        category: string | null;
        image_url: string | null;
      };
      const fullSnapshots: Snap[] = effectiveIds
        .map((id) => piecesById.get(id))
        .filter((p): p is SelectedPiece => Boolean(p))
        .map((p) => ({
          rms_id: p.id,
          title: p.title,
          category: p.category,
          image_url: p.image ? withCdnWidth(p.image, 480) : null,
        }));

      const SNAPSHOT_MAX_BYTES = 15500; // leave headroom under the 16,000 cap
      const bytes = (v: unknown) =>
        typeof TextEncoder !== "undefined"
          ? new TextEncoder().encode(JSON.stringify(v)).length
          : JSON.stringify(v).length;

      let itemSnapshots: Snap[] = fullSnapshots;
      if (bytes(itemSnapshots) > SNAPSHOT_MAX_BYTES) {
        itemSnapshots = fullSnapshots.map((s) => ({ ...s, image_url: null }));
      }
      if (bytes(itemSnapshots) > SNAPSHOT_MAX_BYTES) {
        itemSnapshots = itemSnapshots.map((s) => ({
          ...s,
          title: s.title.length > 60 ? s.title.slice(0, 57) + "…" : s.title,
        }));
      }
      // Final guard — if still over cap (extreme edge: 50 items, very long
      // category names), drop trailing items rather than let RLS reject the
      // whole inquiry. rms_ids stay in metadata so admin loses nothing.
      while (bytes(itemSnapshots) > SNAPSHOT_MAX_BYTES && itemSnapshots.length > 1) {
        itemSnapshots = itemSnapshots.slice(0, -1);
      }

      // Snapshot for the admin email — keep the original (with images) so the
      // email can show product thumbnails. The DB row only stores the trimmed
      // version to stay under the RLS cap.
      const emailItemSnapshots = fullSnapshots;

      // Resolve catalog rms_ids → DB UUIDs for the typed `item_ids` column.
      // Failures are non-fatal — snapshots + metadata.rms_ids preserve the
      // selection even if a row was retired between baked catalog and DB.
      let resolvedUuids: string[] = [];
      if (effectiveIds.length > 0) {
        const { data: rows } = await supabase
          .from("inventory_items")
          .select("id,rms_id")
          .in("rms_id", effectiveIds);
        if (rows) {
          const uuidByRms = new Map(rows.map((r) => [r.rms_id, r.id]));
          resolvedUuids = effectiveIds
            .map((id) => uuidByRms.get(id))
            .filter((x): x is string => Boolean(x));
        }
      }

      // Client-generated ID so we don't depend on RLS SELECT to read the row
      // back after insert. Anon users have INSERT-only access; .select().single()
      // returned empty under RLS and threw a false "couldn't send" error even
      // when the row actually saved. We assign the UUID, insert, and forward
      // the same id to the notify endpoint.
      const inquiryId =
        typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null;

      const payload = {
        ...(inquiryId ? { id: inquiryId } : {}),
        name: name.trim().slice(0, 200),
        email: email.trim().slice(0, 320),
        phone: phone.trim() ? phone.trim().slice(0, 50) : null,
        subject: subject.slice(0, 250) || null,
        message: messageLines.join("\n").slice(0, 5000),
        // Legacy single-item column kept for backward compat with older admin code.
        item_id: resolvedUuids[0] ?? null,
        item_ids: resolvedUuids,
        item_snapshots: itemSnapshots,
        metadata: {
          project_date: projectDate || null,
          budget: budget || null,
          scope: scope || null,
          rms_ids: effectiveIds,
        },
      };

      const { error } = await supabase.from("inquiries").insert(payload);

      if (error) {
        // Log full detail so admin can diagnose RLS / WITH CHECK failures
        // (e.g. item_snapshots > 16KB, item_ids > 50).
        console.error("Inquiry insert failed:", error);
        setErrorMsg(
          `We couldn't send that just now. Please email ${SUPPORT_EMAIL} and we'll respond directly.`,
        );
        return;
      }

      const inserted = { id: inquiryId };

      // Fire-and-forget owner notification to info@eclectichive.com.
      // Failure here doesn't block the user — the inquiry is already saved
      // and visible in the admin inbox.
      fetch("/api/public/notify-inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: payload.name,
          email: payload.email,
          phone: payload.phone,
          subject: payload.subject,
          message: payload.message,
          project_date: projectDate || null,
          budget: budget || null,
          scope: scope || null,
          items: emailItemSnapshots,
          inquiry_id: inserted?.id ?? null,
        }),
      })
        .then((res) => {
          if (!res.ok) {
            console.error("Inquiry notification endpoint returned non-OK", {
              status: res.status,
              inquiry_id: inserted?.id ?? null,
            });
          }
        })
        .catch((err) => {
          console.error("Inquiry notification failed", {
            err,
            inquiry_id: inserted?.id ?? null,
          });
        });

      if (typeof window !== "undefined") {
        window.localStorage.setItem(RATE_LIMIT_KEY, String(Date.now()));
      }

      // Track conversion in GA4. Primary category = the most-frequent category
      // among selected pieces (so a 12-item inquiry that's mostly tableware
      // reads as "tableware"). Item names truncated to first 5 inside helper.
      const selectedPieces = effectiveIds
        .map((id) => piecesById.get(id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      const categoryCounts = new Map<string, number>();
      for (const p of selectedPieces) {
        if (!p.category) continue;
        categoryCounts.set(p.category, (categoryCounts.get(p.category) ?? 0) + 1);
      }
      const primaryCategory =
        [...categoryCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      analytics.inquirySubmitted({
        item_count: effectiveIds.length,
        primary_category: primaryCategory,
        item_names: selectedPieces.map((p) => p.title),
        message_length: payload.message.length,
        has_phone: Boolean(payload.phone),
        has_date: Boolean(projectDate),
        has_budget: Boolean(budget),
      });

      clearInquiry();
      setPieces([]);
      setRemovedIds(new Set());
      setSubmittedCount(effectiveIds.length);
      setSuccess(true);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-screen bg-cream text-charcoal pb-24 lg:pb-32"
      style={{
        paddingTop: "calc(var(--nav-h) + clamp(1.5rem, 3vw, 2rem))",
        // Contact reads narrower than home — pin canvas to 1400.
        ["--canvas-max" as string]: "1400px",
      }}
    >
      <div className="fluid-canvas">
        <div className="grid lg:grid-cols-12" style={{ gap: "clamp(2.5rem, 1rem + 3vw, 4rem)" }}>
          {/* LEFT — editorial intro */}
          <aside className="lg:col-span-5 lg:sticky lg:top-32 lg:self-start">
            <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/50">CONTACT</p>
            <h1 className="page-title mt-6 text-charcoal">LET'S COLLABORATE</h1>
            <p className="mt-6 lg:mt-8 max-w-md text-[12px] uppercase tracking-[0.18em] leading-[1.9] text-charcoal/65">
              We would love to hear about your project and how we can support your needs. Every
              style brief request is personally reviewed and answered within two business days.
              Thank you for reaching out to us!
            </p>
            <a
              href="/stylebrief"
              className="mt-6 inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-charcoal/75 hover:text-charcoal border-b border-charcoal/30 hover:border-charcoal pb-1"
            >
              HAVE YOUR INSPO IMAGES? BUILD A STYLE BRIEF →
            </a>
            <div className="mt-10 lg:mt-12 space-y-5">
              <p>
                <span className="block text-[11px] uppercase tracking-[0.22em] text-charcoal/40 mb-1">
                  EMAIL
                </span>
                <a
                  className="editorial-link text-[12px] uppercase tracking-[0.18em] text-charcoal/80"
                  href={`mailto:${SUPPORT_EMAIL}`}
                >
                  {SUPPORT_EMAIL}
                </a>
              </p>
              <p>
                <span className="block text-[11px] uppercase tracking-[0.22em] text-charcoal/40 mb-1">
                  ATELIER
                </span>
                <span className="text-[12px] uppercase tracking-[0.18em] text-charcoal/80">
                  Denver, Colorado
                </span>
              </p>
            </div>

            {/* Editorial video accent — desktop only */}
            <div
              ref={videoFrameRef}
              aria-hidden
              className="hidden lg:block mt-12 relative aspect-[4/5] w-full max-w-md overflow-hidden bg-charcoal ring-1 ring-charcoal/10"
            >
              {desktopVideo && videoNear && (
                <video
                  src="https://wdyfavzfquegrxklcpmq.supabase.co/storage/v1/object/public/videos/dunton-easton/01-rehearsal.mp4"
                  poster={withCdnWidth(
                    "https://wdyfavzfquegrxklcpmq.supabase.co/storage/v1/object/public/videos/dunton-easton/01-rehearsal.jpg",
                    900,
                  )}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="none"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
            </div>
          </aside>

          {/* RIGHT — single form */}
          <section id="inquiry" className="lg:col-span-7 scroll-mt-32">
            {success ? (
              <SuccessPanel count={submittedCount} />
            ) : (
              <form onSubmit={onSubmit} noValidate className="space-y-12 lg:space-y-16">
                {/* 1. YOUR INFORMATION */}
                <FormSection number="01" label="Your information">
                  <div className="grid sm:grid-cols-2 gap-x-8 gap-y-5 lg:gap-y-6">
                    <Field label="Name" required>
                      <UnderlineInput
                        value={name}
                        onChange={setName}
                        autoComplete="name"
                        required
                      />
                    </Field>
                    <Field label="Email" required>
                      <UnderlineInput
                        value={email}
                        onChange={setEmail}
                        type="email"
                        autoComplete="email"
                        required
                      />
                    </Field>
                    <Field label="Phone">
                      <UnderlineInput
                        value={phone}
                        onChange={setPhone}
                        type="tel"
                        autoComplete="tel"
                      />
                    </Field>
                    <Field label="Project date">
                      <UnderlineInput
                        value={projectDate}
                        onChange={setProjectDate}
                        placeholder="E.G. OCTOBER 2026"
                      />
                    </Field>
                  </div>

                  {/* Honeypot — hidden from users, visible to bots. */}
                  <div
                    aria-hidden
                    className="absolute opacity-0 pointer-events-none -left-[10000px] top-auto"
                  >
                    <label>
                      Company
                      <input ref={honeypotRef} type="text" tabIndex={-1} autoComplete="off" />
                    </label>
                  </div>
                </FormSection>

                {/* 2. PROJECT DETAILS */}
                <FormSection number="02" label="Project details">
                  <div className="space-y-6 lg:space-y-8">
                    <Field label="Budget" asGroup>
                      <PillGroup options={[...BUDGET_RANGES]} value={budget} onChange={setBudget} />
                    </Field>
                    <Field label="Scope of work" asGroup>
                      <PillGroup options={[...SCOPE_OPTIONS]} value={scope} onChange={setScope} />
                    </Field>
                  </div>
                </FormSection>

                {/* 3. VISION + SELECTED PIECES */}
                <FormSection number="03" label="Vision + wish list">
                  {effectiveIds.length > 0 && (
                    <div className="mb-10">
                      <div className="flex items-baseline justify-between gap-4 mb-4">
                        <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/45">
                          SELECTED FROM COLLECTION ({String(effectiveIds.length).padStart(2, "0")})
                        </p>
                        {selectionStatus === "loading" && (
                          <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/40">
                            LOADING TITLES…
                          </p>
                        )}
                      </div>
                      {(selectionStatus === "error" || unresolvedIds.length > 0) && (
                        <div className="mb-4 border-l-2 border-charcoal/40 pl-4 py-2">
                          <p className="text-[11px] uppercase tracking-[0.22em] leading-[1.7] text-charcoal/75">
                            {selectionStatus === "error"
                              ? "COULDN'T LOAD YOUR SELECTION."
                              : `${unresolvedIds.length} ITEM${unresolvedIds.length === 1 ? "" : "S"} COULDN'T BE FOUND IN OUR COLLECTION: ${unresolvedIds.map((id) => id.slice(-6).toUpperCase()).join(" · ")}.`}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-4">
                            <button
                              type="button"
                              onClick={retryFetch}
                              className="text-[11px] uppercase tracking-[0.22em] text-charcoal underline underline-offset-4 hover:text-charcoal/70 focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
                            >
                              RETRY
                            </button>
                            {unresolvedIds.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRemovedIds((prev) => {
                                    const next = new Set(prev);
                                    unresolvedIds.forEach((id) => next.add(id));
                                    return next;
                                  })
                                }
                                className="text-[11px] uppercase tracking-[0.22em] text-charcoal underline underline-offset-4 hover:text-charcoal/70 focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
                              >
                                REMOVE MISSING
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      <ul className="divide-y" style={{ borderColor: "var(--archive-rule)" }}>
                        {effectiveIds.map((id) => {
                          const p = piecesById.get(id);
                          const shortId = id.slice(-6).toUpperCase();
                          const thumb = p?.image ? withCdnWidth(p.image, 240) : null;
                          const initial =
                            p?.category?.trim().charAt(0).toUpperCase() ||
                            p?.title?.trim().charAt(0).toUpperCase() ||
                            "·";
                          const isMissing = selectionStatus === "ready" && !p;
                          return (
                            <li
                              key={id}
                              className="flex items-center justify-between gap-6 py-3 border-t first:border-t-0"
                              style={{ borderColor: "var(--archive-rule)" }}
                            >
                              <div className="flex items-center gap-4 min-w-0">
                                <div
                                  className="shrink-0 w-14 h-14 bg-charcoal/[0.04] overflow-hidden flex items-center justify-center"
                                  aria-hidden
                                >
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      width={56}
                                      height={56}
                                      alt=""
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span
                                      className={`text-[11px] uppercase tracking-[0.22em] ${isMissing ? "text-charcoal/30" : "text-charcoal/45"}`}
                                    >
                                      {isMissing ? "?" : initial}
                                    </span>
                                  )}
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <span
                                    className={`text-[12px] uppercase tracking-[0.18em] truncate ${isMissing ? "text-charcoal/45 line-through" : "text-charcoal/85"}`}
                                  >
                                    {p
                                      ? p.title
                                      : selectionStatus === "loading"
                                        ? "LOADING…"
                                        : `MISSING ITEM ${shortId}`}
                                  </span>
                                  {p?.category && (
                                    <span className="mt-1 text-[11px] uppercase tracking-[0.22em] text-charcoal/40 truncate">
                                      {p.category}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => removePiece(id)}
                                className="text-[11px] uppercase tracking-[0.22em] text-charcoal/45 hover:text-charcoal focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream shrink-0"
                              >
                                REMOVE
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  <Field label="Describe your vision or add a wish list" required>
                    <textarea
                      value={vision}
                      onChange={(e) => {
                        setVision(e.target.value);
                        // Auto-grow: reset to min then expand to content.
                        // Keeps single-line entries compact and long ones
                        // fully visible without scrollbars on mobile.
                        const el = e.currentTarget;
                        el.style.height = "auto";
                        el.style.height = `${Math.min(el.scrollHeight, 600)}px`;
                      }}
                      rows={6}
                      maxLength={5000}
                      required
                      className="w-full bg-transparent border-0 border-b border-charcoal/30 focus:border-charcoal focus:outline-none py-3 text-[12px] uppercase tracking-[0.18em] leading-[1.9] text-charcoal placeholder:text-charcoal/35 resize-none transition-colors overflow-hidden"
                      placeholder="COLORWAY, MATERIALS, COLLECTION ITEMS, AND VENUE DETAILS ARE ALL GREAT PLACES TO START."
                    />
                  </Field>
                </FormSection>

                {/* Submit */}
                <div className="pt-4">
                  {errorMsg && (
                    <p
                      id="contact-error"
                      role="alert"
                      aria-live="assertive"
                      className="mb-6 text-[12px] uppercase tracking-[0.18em] leading-[1.7] text-charcoal/80 border-l-2 border-charcoal/40 pl-4"
                    >
                      {errorMsg}
                    </p>
                  )}
                  <button
                    type="submit"
                    aria-invalid={!!errorMsg}
                    aria-describedby={errorMsg ? "contact-error" : undefined}
                    disabled={
                      submitting ||
                      selectionStatus === "loading" ||
                      selectionStatus === "error" ||
                      unresolvedIds.length > 0
                    }
                    className="text-[12px] uppercase tracking-[0.18em] border border-charcoal px-8 py-4 hover:bg-charcoal hover:text-cream transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
                  >
                    {submitting
                      ? "SENDING…"
                      : selectionStatus === "loading"
                        ? "LOADING SELECTED ITEMS…"
                        : selectionStatus === "error"
                          ? "RESOLVE SELECTION TO SEND"
                          : unresolvedIds.length > 0
                            ? "RESOLVE MISSING ITEMS TO SEND"
                            : "SEND STYLE BRIEF REQUEST"}
                  </button>
                  <p className="mt-6 text-[11px] uppercase tracking-[0.22em] text-charcoal/45">
                    OR EMAIL US DIRECTLY AT{" "}
                    <a className="editorial-link" href={`mailto:${SUPPORT_EMAIL}`}>
                      {SUPPORT_EMAIL}
                    </a>
                    .
                  </p>
                </div>
              </form>
            )}
          </section>
        </div>

        {/* FAQ hidden for now */}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Form primitives — quiet editorial styling, underline inputs, pill choices
// ---------------------------------------------------------------------------

function FormSection({
  number,
  label,
  children,
}: {
  number: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className="border-t pt-8 lg:pt-10 relative"
      style={{ borderColor: "var(--archive-rule)" }}
    >
      <div className="flex items-baseline gap-4 mb-8 lg:mb-10">
        <span className="text-[12px] uppercase tracking-[0.18em] text-charcoal/40 tabular-nums">
          {number}
        </span>
        <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/55">{label}</p>
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  required,
  asGroup,
  children,
}: {
  label: string;
  required?: boolean;
  asGroup?: boolean;
  children: React.ReactNode;
}) {
  const reactId = useId();
  if (asGroup) {
    const labelId = `field-${reactId}-label`;
    return (
      <div role="group" aria-labelledby={labelId} className="block">
        <p
          id={labelId}
          className="block text-[11px] uppercase tracking-[0.22em] text-charcoal/45 mb-3"
        >
          {label}
          {required && <span className="text-charcoal/30"> ·</span>}
        </p>
        {children}
      </div>
    );
  }
  return (
    <label className="block">
      <span className="block text-[11px] uppercase tracking-[0.22em] text-charcoal/45 mb-3">
        {label}
        {required && <span className="text-charcoal/30"> ·</span>}
      </span>
      {children}
    </label>
  );
}

function UnderlineInput({
  value,
  onChange,
  type = "text",
  required,
  autoComplete,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  autoComplete?: string;
  placeholder?: string;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      autoComplete={autoComplete}
      placeholder={placeholder}
      className="w-full bg-transparent border-0 border-b border-charcoal/30 focus:border-charcoal focus:outline-none py-3 lg:py-2 text-[12px] uppercase tracking-[0.18em] text-charcoal placeholder:text-charcoal/35 transition-colors"
    />
  );
}

function PillGroup({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((opt) => {
        const active = value === opt;
        return (
          <button
            key={opt}
            type="button"
            onClick={() => onChange(active ? "" : opt)}
            aria-pressed={active}
            className={[
              "text-[12px] uppercase tracking-[0.18em] px-4 py-2 border transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-charcoal/40 focus-visible:ring-offset-2 focus-visible:ring-offset-cream",
              active
                ? "bg-charcoal text-cream border-charcoal"
                : "border-charcoal/25 text-charcoal/70 hover:border-charcoal/60 hover:text-charcoal",
            ].join(" ")}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}

function SuccessPanel({ count }: { count: number }) {
  return (
    <div className="border-t pt-12" style={{ borderColor: "var(--archive-rule)" }}>
      <p className="text-[11px] uppercase tracking-[0.22em] text-charcoal/50">RECEIVED</p>
      <h2
        className="mt-6 font-display uppercase max-w-xl text-charcoal"
        style={{
          fontWeight: 400,
          fontSize: "clamp(2rem, 1rem + 2.5vw, 3rem)",
          lineHeight: 1.05,
          letterSpacing: "0.04em",
        }}
      >
        THANK YOU. YOUR STYLE BRIEF REQUEST IS WITH THE ATELIER.
      </h2>
      {count > 0 && (
        <p className="mt-6 text-[11px] uppercase tracking-[0.22em] text-charcoal/55">
          LOGGED WITH {String(count).padStart(2, "0")} PIECE
          {count === 1 ? "" : "S"} FROM YOUR COLLECTION FOLDER.
        </p>
      )}
      <p className="mt-6 max-w-lg text-[12px] uppercase tracking-[0.18em] leading-[1.9] text-charcoal/70">
        WE RESPOND WITHIN TWO BUSINESS DAYS. IF YOUR EVENT IS TIME-SENSITIVE, EMAIL US DIRECTLY AT{" "}
        <a className="editorial-link" href={`mailto:${SUPPORT_EMAIL}`}>
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
    </div>
  );
}
