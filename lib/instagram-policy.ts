/**
 * What the site posts to Instagram: paintings and their making-of reels, never
 * the photographs (owner's decision, December 2026). Voting and press posts are
 * made by hand in the admin and are unaffected.
 *
 * Pure, so the drafting (app/actions/instagram.ts, scripts/instagram/
 * generate-posts.ts) and the publisher (lib/instagram-publish.ts) share one rule.
 */
export const NEVER_POSTED_TYPES = ["photograph"] as const;

/** Whether a post of this type (InstagramPost.type) may be published. */
export function isPostableType(type: string): boolean {
  return !(NEVER_POSTED_TYPES as readonly string[]).includes(type);
}

/** The only catalogue type new posts are drafted from. */
export const DRAFTED_PRODUCT_TYPE = "painting";
