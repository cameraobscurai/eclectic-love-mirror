import { describe, expect, it } from "vitest";
import {
  alternateFramedCoverSrc,
  framedCoverSrc600,
  framedCoverSrcSet,
} from "../src/lib/cover-framed";

const stored =
  "https://example.supabase.co/storage/v1/object/public/photos/framed-covers/3001/hash-1200.webp?v=7";
const small = stored.replace("-1200.webp", "-600.webp");

describe("verified frame derivatives", () => {
  it("serves existing immutable sizes, skipping the second resize endpoint", () => {
    expect(framedCoverSrc600(stored)).toBe(small);
    expect(framedCoverSrcSet(stored)).toBe(`${small} 600w, ${stored} 1200w`);
    expect(framedCoverSrc600(stored)).not.toContain("/render/image/");
  });

  it("retries the other actual candidate and preserves URL versioning", () => {
    expect(alternateFramedCoverSrc(stored, small)).toBe(stored);
    expect(alternateFramedCoverSrc(stored, stored)).toBe(small);
  });

  it("keeps a noncanonical frame URL untouched without inventing siblings", () => {
    const other = "https://example.supabase.co/storage/v1/object/public/photos/custom.webp";
    expect(framedCoverSrc600(other)).toBe(other);
    expect(framedCoverSrcSet(other)).toBeUndefined();
    expect(alternateFramedCoverSrc(other, other)).toBeNull();
  });
});
