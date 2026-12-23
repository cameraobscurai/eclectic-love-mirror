import { describe, expect, it } from "vitest";
import { ownerOfPhoto, pickVariantPhotos } from "@/lib/variant-photos";

const u = (name: string) => `https://cdn.test/inventory/${encodeURIComponent(name)}.png`;
const opt = (id: string, title: string, photos: string[], pinned: string | null = null) => ({
  id,
  title,
  photos: photos.map(u),
  pinned: pinned ? u(pinned) : null,
});
const pick = (options: ReturnType<typeof opt>[]) => {
  const out = pickVariantPhotos(options);
  return Object.fromEntries(options.map((o) => [o.id, out.get(o.id) ?? null]));
};

describe("pickVariantPhotos", () => {
  it("uses the photo only this option carries, not a file-name guess", () => {
    const got = pick([
      opt("17", 'Tabitha 17.25" Tray', ["TABITHA Set", "TABITHA_17in"]),
      opt("20", 'Tabitha 20" Tray', ["TABITHA Set", "TABITHA_20in"]),
      opt("23", 'Tabitha 23" Tray', ["TABITHA Set", "TABITHA_23in"]),
    ]);
    expect(got["17"]).toBe(u("TABITHA_17in"));
  });

  it("does not borrow a same-size sibling's photo", () => {
    const got = pick([
      opt("g11", 'Alumina 11" Grey Plate', ["ALUMINA Set", "ALUMINA 11"]),
      opt("c9", 'Alumina 9" Cream Plate', ["ALUMINA Set", "ALUMINA 9", "ALUMINA 9 Cream"]),
      opt("g9", 'Alumina 9" Grey Plate', ["ALUMINA Set", "ALUMINA 9"]),
    ]);
    expect(got).toEqual({
      g11: u("ALUMINA 11"),
      c9: u("ALUMINA 9 Cream"),
      g9: u("ALUMINA 9"),
    });
  });

  it("breaks a tie between an option's own photos by size and words", () => {
    const got = pick([
      opt("k", "Nisha Matte Black Knife", ["NISHA Set"]),
      opt("d", "Nisha/Vidal Dessert Knife", [
        "NISHA Set",
        "NISHA Dinner Knife",
        "NISHA VIDAL Dessert Knife",
      ]),
      opt("f", "Nisha Matte Black Fork", ["NISHA Set", "NISHA Fork"]),
    ]);
    expect(got.d).toBe(u("NISHA VIDAL Dessert Knife"));
    // Only the group shot: it has no photo of its own.
    expect(got.k).toBeNull();
  });

  it("finds the right size when every record carries every size", () => {
    const all = ["FARROW 31", "FARROW 38", "FARROW 43"];
    const got = pick([
      opt("31", 'Farrow 31" Column', ["FARROW Set", ...all]),
      opt("38", 'Farrow 38" Column', ["FARROW Set", ...all]),
      opt("43", 'Farrow 43" Column', ["482c7fde72c1e3f7", ...all]),
    ]);
    expect(got).toEqual({ "31": u("FARROW 31"), "38": u("FARROW 38"), "43": u("FARROW 43") });
  });

  it("ignores words that every option in the family shares", () => {
    const got = pick([
      opt("l", "Auskin Large Leather Basket", ["AUSKIN Large Basket"]),
      opt("s", "Auskin Small Leather Basket", ["AUSKIN leather basket 0", "AUSKIN Small Basket"]),
    ]);
    expect(got.s).toBe(u("AUSKIN Small Basket"));
  });

  it("reads no size out of an upload's random file name", () => {
    const got = pick([
      opt("5", "Monroe Single 5'", ["7c04fb69f7a26093", "d0b10e7872b5a57e"]),
      opt("8", "Monroe Single 8'", ["MONROE Single 8"]),
    ]);
    expect(got["5"]).toBe(u("7c04fb69f7a26093"));
  });

  it("lets options share the only photo they have", () => {
    const got = pick([
      opt("a", "Nima Banquette - Single", ["NIMA"]),
      opt("b", "Nima Banquette - Double", ["NIMA 1"]),
      opt("c", "Nima Banquette - Walnut", ["NIMA 1"]),
    ]);
    expect(got.b).toBe(u("NIMA 1"));
    expect(got.c).toBe(u("NIMA 1"));
  });

  it("always honours the photo staff pinned", () => {
    const got = pick([
      opt("t", 'Jina 14" Vase', ["JINA Short", "JINA Tall"], "JINA Tall"),
      opt("s", 'Jina 7.5" Vase', ["JINA Duo", "JINA Short"]),
    ]);
    expect(got.t).toBe(u("JINA Tall"));
  });
});

describe("ownerOfPhoto", () => {
  const variants = [
    {
      id: "a",
      imageUrl: u("LUNA Taupe"),
      photos: [u("LUNA Set"), u("LUNA Taupe"), u("LUNA Side")],
    },
    { id: "b", imageUrl: u("LUNA Velvet"), photos: [u("LUNA Velvet")] },
  ];
  it("gives chosen photos and extra angles to their option, and set shots to none", () => {
    expect(ownerOfPhoto(u("LUNA Velvet"), variants)?.id).toBe("b");
    expect(ownerOfPhoto(u("LUNA Side"), variants)?.id).toBe("a");
    expect(ownerOfPhoto(u("LUNA Set"), variants)).toBeNull();
    expect(ownerOfPhoto(u("LUNA Room"), variants)).toBeNull();
  });
});
