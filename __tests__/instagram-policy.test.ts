import { describe, it, expect } from "vitest";
import { captionForPost, captionsByWork, DRAFTED_PRODUCT_TYPE, filmsToReel, isPostableType, lastPostedByWork, longestUnseenFirst, NEVER_POSTED_TYPES, SOUND_NUDGE, withSoundNudge, worksWithImagePost } from "@/lib/instagram-policy";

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

describe("which works can still be drafted as an image post", () => {
  it("rules out a work with an earlier image post of any status, but not one with only reels", () => {
    const used = worksWithImagePost([
      { productId: "lora-bay", type: "painting" },
      { productId: "lora-bay", type: "reel" },
      { productId: "ravenna-canola", type: "reel" },
      { productId: "skipped-one", type: "painting" },
      { productId: "old-photo", type: "photograph" },
      { productId: null, type: "voting" },
      { productId: "press-thing", type: "press" },
    ]);
    expect([...used].sort()).toEqual(["lora-bay", "old-photo", "skipped-one"]);
  });

  it("gathers each work's captions, ignoring blank ones and posts with no work", () => {
    const by = captionsByWork([
      { productId: "lora-bay", caption: "Reel caption" },
      { productId: "lora-bay", caption: "Image caption" },
      { productId: "ravenna-canola", caption: "  " },
      { productId: null, caption: "Vote!" },
    ]);
    expect(by.get("lora-bay")).toEqual(["Reel caption", "Image caption"]);
    expect(by.has("ravenna-canola")).toBe(false);
    expect([...by.keys()]).toEqual(["lora-bay"]);
  });
});

describe("which films still need a reel", () => {
  const films = [
    { productId: "lora-bay", videoUrl: "https://blob/making-of/lora-bay-v6.mp4" },
    { productId: "ravenna-canola", videoUrl: "https://blob/making-of/ravenna-canola-v6.mp4" },
    { productId: "local-farm-painting", videoUrl: "https://blob/making-of/local-farm-v5.mp4" },
    { productId: null, videoUrl: "https://blob/making-of/orphan.mp4" },
  ];

  it("returns films whose current file has never been queued as a reel", () => {
    const left = filmsToReel(films, [
      // Lora Bay's reel shows the old film, so the new one still needs a reel.
      { type: "reel", imageUrl: "https://blob/reels/lora-bay-OLD.mp4" },
      // Ravenna Canola's current film is already a reel (query string ignored).
      { type: "reel", imageUrl: "https://blob/making-of/ravenna-canola-v6.mp4?v=1" },
      // An image post of the same URL doesn't count as a reel.
      { type: "painting", imageUrl: "https://blob/making-of/local-farm-v5.mp4" },
    ]);
    expect(left.map((f) => f.productId)).toEqual(["lora-bay", "local-farm-painting"]);
  });

  it("counts a film as reeled when its current reel cut was queued, but not a cut of an older film", () => {
    const film = (v: string, cut: string | null) => ({
      productId: v, videoUrl: `https://blob/making-of/faststart/${v}-v6.mp4`, reelUrl: cut,
    });
    const left = filmsToReel(
      [
        film("lora-bay", "https://blob/making-of/reels/lora-bay-v6-reel.mp4"),
        film("peasemarsh", "https://blob/making-of/reels/peasemarsh-v5-reel.mp4"),
        film("singhampton", null),
      ],
      [
        { type: "reel", imageUrl: "https://blob/making-of/reels/lora-bay-v6-reel.mp4" },
        // Stale cut on the row (an older film): its queued reel doesn't count.
        { type: "reel", imageUrl: "https://blob/making-of/reels/peasemarsh-v5-reel.mp4" },
      ]
    );
    expect(left.map((f) => f.productId)).toEqual(["peasemarsh", "singhampton"]);
  });

  it("counts a film as reeled when a reel posted its cut made the earlier way", () => {
    const film = { productId: "lora-bay", videoUrl: "https://blob/making-of/faststart/lora-bay-v6.mp4", reelUrl: "https://blob/making-of/reels/lora-bay-v6-reel.mp4" };
    expect(filmsToReel([film], [{ type: "reel", imageUrl: "https://blob/making-of/reels/lora-bay-v6-intro.mp4" }])).toEqual([]);
  });

  it("never returns a film with no painting", () => {
    expect(filmsToReel(films, []).map((f) => f.productId)).not.toContain(null);
  });
});

describe("the sound nudge on reel captions", () => {
  it("opens a reel caption with it, once", () => {
    const once = withSoundNudge("  Lora Bay, at first light.");
    expect(once).toBe(`${SOUND_NUDGE}\n\nLora Bay, at first light.`);
    expect(withSoundNudge(once)).toBe(once);
  });

  it("is added to reels only", () => {
    expect(captionForPost("reel", "Lora Bay")).toBe(`${SOUND_NUDGE}\n\nLora Bay`);
    for (const type of ["painting", "photograph", "voting", "press"]) {
      expect(captionForPost(type, "Lora Bay")).toBe("Lora Bay");
    }
  });
});

describe("the order of posts awaiting approval", () => {
  const day = (d: string) => new Date(`2026-12-${d}T15:00:00Z`);

  it("takes a work's latest post, image or reel, whatever order they come in", () => {
    const last = lastPostedByWork([
      { productId: "lora-bay", postedAt: day("09") },
      { productId: "lora-bay", postedAt: day("30") },
      { productId: "lora-bay", postedAt: day("12") },
      { productId: "no-date", postedAt: null },
      { productId: null, postedAt: day("11") },
    ]);
    expect([...last]).toEqual([["lora-bay", day("30")]]);
  });

  it("puts never-posted works first, then the longest off the feed, keeping ties in order", () => {
    const last = new Map([["lora-bay", day("30")], ["bridal-veil", day("05")], ["manitoulin", day("23")]]);
    const queue = ["lora-bay", "never-a", "manitoulin", "bridal-veil", "never-b"].map((productId) => ({ productId }));
    expect(longestUnseenFirst(queue, last).map((p) => p.productId)).toEqual([
      "never-a", "never-b", "bridal-veil", "manitoulin", "lora-bay",
    ]);
    expect(queue[0]!.productId).toBe("lora-bay"); // the input is left alone
  });
});
