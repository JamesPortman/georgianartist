import { describe, it, expect } from "vitest";
import { currentReelUrl, expectedReelUrl, isCutOfFilm, reelCutPathname, reelIntroArgs, REEL_INTRO_SECONDS } from "@/lib/reel-intro";

const FILM = "https://x.public.blob.vercel-storage.com/making-of/faststart/lora-bay-v6.mp4";
const CUT = "https://x.public.blob.vercel-storage.com/making-of/reels/lora-bay-v6-reel.mp4";

describe("reel cut path", () => {
  it("is derived from the film's file name", () => {
    expect(reelCutPathname(FILM)).toBe("making-of/reels/lora-bay-v6-reel.mp4");
    expect(reelCutPathname(`${FILM}?download=1`)).toBe("making-of/reels/lora-bay-v6-reel.mp4");
    expect(reelCutPathname("https://x/a/B.MP4")).toBe("making-of/reels/B-reel.mp4");
  });

  it("refuses a URL with no file", () => {
    expect(() => reelCutPathname("https://x/making-of/")).toThrow(/Not a film URL/);
  });
});

describe("whether a film's reel cut is current", () => {
  it("is the cut when it was made from the film the row holds", () => {
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: CUT })).toBe(CUT);
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: `${CUT}?v=2` })).toBe(`${CUT}?v=2`);
  });

  it("is null for a cut of an earlier film, an earlier way of cutting, no cut, or a malformed URL", () => {
    const old = CUT.replace("-v6-", "-v5-");
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: old })).toBeNull();
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: CUT.replace("-reel.mp4", "-intro.mp4") })).toBeNull();
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: null })).toBeNull();
    expect(currentReelUrl({ videoUrl: FILM })).toBeNull();
    expect(currentReelUrl({ videoUrl: FILM, reelUrl: "not a url" })).toBeNull();
  });
});

describe("whether a URL is a cut of a film", () => {
  it("is true for the current cut and an earlier way of cutting the same film file", () => {
    expect(isCutOfFilm(FILM, CUT)).toBe(true);
    expect(isCutOfFilm(FILM, `${CUT}?v=2`)).toBe(true);
    expect(isCutOfFilm(FILM, CUT.replace("-reel.mp4", "-intro.mp4"))).toBe(true);
  });

  it("is false for another film file, the film itself, or anything else", () => {
    expect(isCutOfFilm(FILM, CUT.replace("-v6-", "-v5-"))).toBe(false);
    expect(isCutOfFilm(FILM, FILM)).toBe(false);
    expect(isCutOfFilm(FILM, CUT.replace("-reel.mp4", "-other.mp4"))).toBe(false);
    expect(isCutOfFilm(FILM, "not a url")).toBe(false);
  });
});

describe("the ffmpeg command", () => {
  const probe = { width: 1920, height: 1440, frameRate: "30000/1001", hasAudio: true };
  const base = { poster: "p.jpg", film: "f.mp4", out: "o.mp4" };

  it("holds the poster for three seconds, fitted to the film's frame, in front of the film", () => {
    const args = reelIntroArgs({ ...base, probe });
    expect(REEL_INTRO_SECONDS).toBe(3);
    const loop = args.indexOf("-loop");
    expect(args.slice(loop, loop + 8)).toEqual(["-loop", "1", "-framerate", "30000/1001", "-t", "3", "-i", "p.jpg"]);
    expect(args.indexOf("p.jpg")).toBeLessThan(args.indexOf("f.mp4"));
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("scale=1920:1440:force_original_aspect_ratio=decrease,pad=1920:1440");
    expect(graph).toContain("[still][film]concat=n=2:v=1:a=0[v]");
    // The soundtrack starts under the still, not after it, and is padded to
    // the end of the picture.
    expect(graph).toContain("[1:a]aresample=48000,aformat=channel_layouts=stereo,apad[a]");
    expect(graph).not.toContain("anullsrc");
    expect(args).toEqual(expect.arrayContaining(["-map", "[v]", "-map", "[a]", "-shortest", "-c:a", "aac", "+faststart"]));
    expect(args.at(-1)).toBe("o.mp4");
  });

  it("concats video only when the film has no soundtrack", () => {
    const args = reelIntroArgs({ ...base, probe: { ...probe, hasAudio: false } });
    const graph = args[args.indexOf("-filter_complex") + 1]!;
    expect(graph).toContain("[still][film]concat=n=2:v=1:a=0[v]");
    expect(graph).not.toContain("[1:a]");
    expect(args).not.toContain("[a]");
    expect(args).not.toContain("-shortest");
    expect(args).not.toContain("-c:a");
  });

  it("takes another hold length", () => {
    const args = reelIntroArgs({ ...base, probe, seconds: 5 });
    expect(args[args.indexOf("-t") + 1]).toBe("5");
    expect(args.filter((a) => a === "5")).toHaveLength(1);
  });

  it("refuses sizes libx264 can't encode", () => {
    expect(() => reelIntroArgs({ ...base, probe: { ...probe, width: 1921 } })).toThrow(/not even/);
    expect(() => reelIntroArgs({ ...base, probe: { ...probe, height: 0 } })).toThrow(/Bad film size/);
  });
});

describe("where an uploaded reel cut is looked for", () => {
  it("is the cut's path on the film's own Blob store", () => {
    expect(
      expectedReelUrl(FILM)
    ).toBe(CUT);
    expect(expectedReelUrl(`${FILM}?v=3`)).toBe(CUT);
  });

  it("throws on something that isn't a URL", () => {
    expect(() => expectedReelUrl("lora-bay-v6.mp4")).toThrow();
  });
});
