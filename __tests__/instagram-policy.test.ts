import { describe, it, expect } from "vitest";
import { DRAFTED_PRODUCT_TYPE, isPostableType, NEVER_POSTED_TYPES } from "@/lib/instagram-policy";

describe("what is posted to Instagram", () => {
  it("never a photograph", () => {
    expect(isPostableType("photograph")).toBe(false);
    expect(NEVER_POSTED_TYPES).toEqual(["photograph"]);
  });

  it("paintings, their reels, and the hand-made voting and press posts", () => {
    for (const t of ["painting", "reel", "voting", "press"]) expect(isPostableType(t)).toBe(true);
  });

  it("drafts new posts from paintings only", () => {
    expect(DRAFTED_PRODUCT_TYPE).toBe("painting");
  });
});
