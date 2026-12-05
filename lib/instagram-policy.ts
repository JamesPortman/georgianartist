/**
 * What the site posts to Instagram: paintings and their making-of reels, never
 * the photographs (owner's decision, December 2026). Voting and press posts are
 * made by hand in the admin and are unaffected.
 *
 * Pure, so the drafting (app/actions/instagram.ts, scripts/instagram/
 * generate-posts.ts) and the publisher (lib/instagram-publish.ts) share one rule.
 */
import { currentReelUrl } from "./reel-intro";

export const NEVER_POSTED_TYPES = ["photograph"] as const;

/** Whether a post of this type (InstagramPost.type) may be published. */
export function isPostableType(type: string): boolean {
  return !(NEVER_POSTED_TYPES as readonly string[]).includes(type);
}

/** The only catalogue type new posts are drafted from. */
export const DRAFTED_PRODUCT_TYPE = "painting";

/**
 * The post types that use up a painting's one still-image post. A reel does
 * not: every painting may be posted once as an image and as reels too, each
 * with its own caption (owner's decision, December 2026). Any status counts,
 * skipped included, since skipping is a deliberate "don't queue this again".
 */
export const IMAGE_POST_TYPES = ["painting", "photograph"] as const;

/** The works that already have an image post, so are not drafted again. */
export function worksWithImagePost(posts: { productId: string | null; type: string }[]): Set<string> {
  const used = new Set<string>();
  for (const p of posts) {
    if (p.productId && (IMAGE_POST_TYPES as readonly string[]).includes(p.type)) used.add(p.productId);
  }
  return used;
}

/** Each work's captions so far, so a new one can be told not to repeat them. */
export function captionsByWork(posts: { productId: string | null; caption: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const p of posts) {
    if (!p.productId || !p.caption.trim()) continue;
    out.set(p.productId, [...(out.get(p.productId) ?? []), p.caption]);
  }
  return out;
}

/**
 * The making-of films not yet queued as a reel, judged by the film file: a
 * painting whose film is republished gets a new reel, since its earlier reels
 * show the old film. Any reel status counts, skipped included. The film is
 * posted at the site's shape (4:3); Instagram accepts that shape for a reel
 * and adds its own bars (owner's choice, December 2026), opening on the
 * finished painting for three seconds (the reel cut, lib/reel-intro.ts).
 */
export function filmsToReel<F extends { productId: string | null; videoUrl: string; reelUrl?: string | null }>(
  films: F[],
  posts: { type: string; imageUrl: string }[]
): F[] {
  const file = (u: string) => u.split("?")[0];
  const reeled = new Set(posts.filter((p) => p.type === "reel").map((p) => file(p.imageUrl)));
  // A reel posts the film's reel cut (lib/reel-intro.ts), or the plain film if
  // it was queued before cuts existed; either way this film has been reeled.
  // A cut of an older film doesn't count: it shows the old painting.
  return films.filter((f) => {
    if (!f.productId || reeled.has(file(f.videoUrl))) return false;
    const cut = currentReelUrl(f);
    return !(cut && reeled.has(file(cut)));
  });
}
