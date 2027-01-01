"use server";

import { currentReelUrl, expectedReelUrl, isCutOfFilm } from "@/lib/reel-intro";
import { captionForPost, captionsByWork, DRAFTED_PRODUCT_TYPE, filmsToReel, lastPostedByWork, longestUnseenFirst, withSoundNudge, worksWithImagePost } from "@/lib/instagram-policy";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/app/actions/admin";
import {
  absoluteImageUrl,
  captionPriceIsStale,
  fetchMediaFingerprint,
  generateCaption,
  generateVotingCaption,
  nextPostingSlot,
  verifyInstagramToken,
  isVideoUrl,
} from "@/lib/instagram";
import type { PostProductData } from "@/lib/instagram";
import { publishQueuedPost, reconcilePosting } from "@/lib/instagram-publish";

// ── Types ─────────────────────────────────────────────────────────────────────

export type QueuePost = {
  id: string;
  type: "painting" | "photograph" | "voting" | "press" | "reel";
  productId: string | null;
  imageUrl: string;
  caption: string;
  status: "pending" | "approved" | "posting" | "posted" | "skipped";
  scheduledAt: string | null;
  postedAt: string | null;
  instagramId: string | null;
  createdAt: string;
};

function toQueuePost(p: {
  id: string;
  type: string;
  productId: string | null;
  imageUrl: string;
  caption: string;
  status: string;
  scheduledAt: Date | null;
  postedAt: Date | null;
  instagramId: string | null;
  createdAt: Date;
}): QueuePost {
  return {
    id: p.id,
    type: p.type as QueuePost["type"],
    productId: p.productId,
    imageUrl: p.imageUrl,
    caption: p.caption,
    status: p.status as QueuePost["status"],
    scheduledAt: p.scheduledAt?.toISOString() ?? null,
    postedAt: p.postedAt?.toISOString() ?? null,
    instagramId: p.instagramId,
    createdAt: p.createdAt.toISOString(),
  };
}

// ── Read ──────────────────────────────────────────────────────────────────────

/** A queued post, with when its work was last on the feed (null: never). */
export type QueuedPost = QueuePost & { lastPostedAt: string | null };

export async function getQueueAction(): Promise<QueuedPost[]> {
  await requireAuth();
  const history = await prisma.instagramPost.findMany({
    where: { status: "posted", productId: { not: null } },
    select: { productId: true, postedAt: true },
  });
  const lastPosted = lastPostedByWork(history);
  const posts = await prisma.instagramPost.findMany({
    where: { status: { in: ["pending", "approved"] } },
    // Approved rows are shown with their scheduled date, so they must sort by
    // it — ordering them by createdAt put a post scheduled for the 14th below
    // one scheduled for the 18th, purely because it was queued later.
    // Pending rows have no scheduledAt yet, so they fall through to createdAt,
    // the order they were generated in, which longestUnseenFirst() keeps for ties.
    orderBy: [
      { status: "asc" },
      { scheduledAt: { sort: "asc", nulls: "last" } },
      { createdAt: "asc" },
    ],
  });
  return [
    ...posts.filter((p) => p.status === "approved"),
    ...longestUnseenFirst(posts.filter((p) => p.status === "pending"), lastPosted),
  ].map((p) => ({
    ...toQueuePost(p),
    lastPostedAt: (p.productId && lastPosted.get(p.productId)?.toISOString()) || null,
  }));
}

export async function getPostedAction(): Promise<QueuePost[]> {
  await requireAuth();
  const posts = await prisma.instagramPost.findMany({
    where: { status: "posted" },
    orderBy: { postedAt: "desc" },
    take: 20,
  });
  return posts.map(toQueuePost);
}

/**
 * Rows stranded in "posting".
 *
 * A publish that errors after the media container was created is ambiguous —
 * the post may or may not be live — so it is deliberately left in "posting"
 * and never auto-retried. Those rows matched no section on this page and so
 * appeared nowhere at all; the only notice was an alert email. This surfaces
 * them so they can be resolved deliberately.
 */
export async function getNeedsReviewAction(): Promise<QueuePost[]> {
  await requireAuth();
  const posts = await prisma.instagramPost.findMany({
    where: { status: "posting" },
    orderBy: { scheduledAt: { sort: "asc", nulls: "last" } },
  });
  return posts.map(toQueuePost);
}

// ── Generate ──────────────────────────────────────────────────────────────────

/**
 * Pull unposted visible products from the DB, generate captions via Claude,
 * and add them to the queue as "pending".
 * Returns how many new posts were queued.
 */
export async function generatePostsAction(count: number = 6): Promise<{ added: number; error?: string }> {
  await requireAuth();

  // A painting may be posted once as a still image and as reels too, each with
  // its own caption (lib/instagram-policy.ts). Only an earlier image post, of
  // any status (skipped means "don't queue this again"), rules a work out here.
  const existing = await prisma.instagramPost.findMany({
    where: { productId: { not: null } },
    select: { productId: true, type: true, caption: true },
  });
  const usedIds = worksWithImagePost(existing);
  const earlierCaptions = captionsByWork(existing);

  // Paintings only: photographs are never posted (lib/instagram-policy.ts).
  // Sold-out work never enters the queue: a caption quotes a price range and
  // invites a purchase, and the cron would publish it weeks later.
  const candidates = await prisma.product.findMany({
    where: { type: DRAFTED_PRODUCT_TYPE, visible: true, soldOut: false, id: { notIn: [...usedIds] } },
    orderBy: { sortOrder: "asc" },
    take: count,
  });

  let added = 0;
  const errors: string[] = [];

  for (const product of candidates) {
    try {
      const productData: PostProductData = {
        id: product.id,
        title: product.title,
        type: product.type as "painting" | "photograph",
        category: product.category,
        sizeType: product.sizeType,
        price: product.price,
        description: product.description,
        image: product.image,
      };
      const caption  = await generateCaption(productData, earlierCaptions.get(product.id));
      const imageUrl = absoluteImageUrl(product.image);

      await prisma.instagramPost.create({
        data: {
          type: product.type,
          productId: product.id,
          imageUrl,
          caption,
          status: "pending",
          // What the artwork looked like when this caption was written. The
          // cron refuses to publish if it has changed since.
          mediaFingerprint: await fetchMediaFingerprint(imageUrl),
        },
      });
      added++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${product.id}: ${msg}`);
    }
  }

  revalidatePath("/admin/instagram");
  return { added, error: errors.length > 0 ? errors.join("; ") : undefined };
}

// ── Approve ───────────────────────────────────────────────────────────────────

export async function approvePostAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  // Find the next open Mon/Wed/Fri slot
  const scheduled = await prisma.instagramPost.findMany({
    where: { status: "approved", scheduledAt: { not: null } },
    select: { scheduledAt: true },
  });
  const occupiedDates = scheduled
    .map((s) => s.scheduledAt)
    .filter((d): d is Date => d !== null);

  let slot: Date;
  try {
    slot = nextPostingSlot(occupiedDates);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not find a posting slot" };
  }

  // Never re-queue a post that is live or going live: approving it again
  // would publish it a second time.
  const approved = await prisma.instagramPost.updateMany({
    where: { id, status: { notIn: ["posted", "posting"] } },
    data: { status: "approved", scheduledAt: slot },
  });
  if (approved.count !== 1) return { error: "This post has already been published, or is being published now." };

  revalidatePath("/admin/instagram");
  return {};
}

// ── Edit caption ──────────────────────────────────────────────────────────────

export async function updateCaptionAction(id: string, caption: string): Promise<{ error?: string }> {
  await requireAuth();
  if (!caption.trim()) return { error: "Caption cannot be empty" };
  await prisma.instagramPost.update({ where: { id }, data: { caption: caption.trim() } });
  revalidatePath("/admin/instagram");
  return {};
}

// ── Skip ──────────────────────────────────────────────────────────────────────

export async function skipPostAction(id: string): Promise<void> {
  await requireAuth();
  await prisma.instagramPost.update({ where: { id }, data: { status: "skipped" } });
  revalidatePath("/admin/instagram");
}

// ── Delete a posted record ────────────────────────────────────────────────────

/**
 * Remove a "posted" row from the history (Recently Posted's Delete). This
 * deletes the site's record only: it does not touch the post on Instagram,
 * which is removed in the app. With the record gone the work counts as never
 * posted, so "Generate posts" / "Generate reels" may draft it again.
 *
 * Posted rows only, in one conditional statement: anything still queued or
 * mid-publish is skipped or reconciled instead, never deleted from here.
 */
export async function deletePostedAction(id: string): Promise<{ error?: string }> {
  await requireAuth();
  const { count } = await prisma.instagramPost.deleteMany({ where: { id, status: "posted" } });
  revalidatePath("/admin/instagram");
  return count === 1 ? {} : { error: "Only a posted record can be deleted, and this one isn't (or is already gone)." };
}

// ── Unapprove / move back to pending ─────────────────────────────────────────

export async function unapprovePostAction(id: string): Promise<void> {
  await requireAuth();
  await prisma.instagramPost.update({
    where: { id },
    data: { status: "pending", scheduledAt: null },
  });
  revalidatePath("/admin/instagram");
}

// ── Publish immediately ───────────────────────────────────────────────────────

/**
 * Publish an approved post right now, instead of waiting for its scheduled
 * slot. Runs the same sequence as the cron (lib/instagram-publish.ts), so the
 * fingerprint check and the duplicate-post guards all apply.
 *
 * Approved-only on purpose: approval is the review gate, and a caption that
 * hasn't been through it shouldn't reach the account by a different door. To
 * post a pending item immediately, approve it first — the slot it takes is
 * released the moment this publishes it.
 */
export async function publishNowAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  if (!process.env.IG_ACCESS_TOKEN || !process.env.IG_BUSINESS_ACCOUNT_ID) {
    return { error: "Instagram credentials are not configured on this deployment." };
  }

  const post = await prisma.instagramPost.findUnique({ where: { id } });
  if (!post) return { error: "Post not found" };

  // Anything other than "approved" means the cron either can't have it or has
  // already taken it. "posting" in particular may be live on Instagram right
  // now — publishing again would duplicate it publicly.
  if (post.status !== "approved") {
    const why: Record<string, string> = {
      pending: "Approve it first. Approval is the review step.",
      posting: "This post is mid-publish or was left for review after an error. Check the Instagram account before doing anything else with it.",
      posted: "This one has already been published.",
      skipped: "This post was skipped.",
    };
    return { error: why[post.status] ?? `Cannot publish a post with status "${post.status}".` };
  }

  // Checked here rather than letting the Graph call fail: a dead token is the
  // most likely reason for this to go wrong, and it deserves a plain answer.
  const health = await verifyInstagramToken();
  if (!health.ok) {
    return { error: `Instagram token is not working: ${health.detail}` };
  }

  const result = await publishQueuedPost(post, "manual");
  revalidatePath("/admin/instagram");

  if (result.outcome === "held") return { error: result.reason };

  if (result.outcome === "failed") {
    return {
      error: result.leftPosting
        ? `Publishing errored after the media container was created, so this post may or may not be live. It has been left in "posting" and will NOT retry. Check Instagram before touching it. Detail: ${result.error}`
        : `Could not publish: ${result.error}`,
    };
  }

  return {};
}

// ── Resolving a stranded "posting" row ────────────────────────────────────────

/**
 * Ask Meta what became of a stranded post, by its media container, and settle
 * it: recorded if it went live, published now if its container is ready but
 * never went out, requeued if the container expired. Only when Meta can't say
 * does it stay here for the two manual buttons below.
 */
export async function checkWithInstagramAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  const post = await prisma.instagramPost.findUnique({ where: { id } });
  if (!post) return { error: "Post not found" };
  if (post.status !== "posting") {
    return { error: `This post is "${post.status}", not awaiting review. Reload the page.` };
  }

  const r = await reconcilePosting(post, {
    label: post.productId ?? post.type,
    isReel: post.type === "reel" || isVideoUrl(post.imageUrl),
  });
  revalidatePath("/admin/instagram");
  if (r.result === "unknown") {
    return { error: `Instagram couldn't settle it (${r.detail}). Check the account, then use one of the buttons.` };
  }
  return {};
}

/**
 * The post did NOT reach Instagram — put it back in the queue.
 *
 * Its original scheduled date is kept. If that date has passed the cron picks
 * it up on its next run, which is what "overdue" handling is for.
 *
 * Only ever call this after checking the account: if the post IS live, this
 * queues a duplicate.
 */
export async function returnToQueueAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  const post = await prisma.instagramPost.findUnique({ where: { id } });
  if (!post) return { error: "Post not found" };
  if (post.status !== "posting") {
    return { error: `This post is "${post.status}", not awaiting review. Reload the page.` };
  }

  await prisma.instagramPost.update({
    where: { id },
    data: { status: "approved", containerId: null, postingStartedAt: null },
  });

  revalidatePath("/admin/instagram");
  return {};
}

/**
 * The post DID reach Instagram — record it as posted so it leaves the queue.
 *
 * instagramId stays null: the publish call never returned one, and inventing a
 * value would be worse than an honest gap in the history.
 */
export async function markAsPostedAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  const post = await prisma.instagramPost.findUnique({ where: { id } });
  if (!post) return { error: "Post not found" };
  if (post.status !== "posting") {
    return { error: `This post is "${post.status}", not awaiting review. Reload the page.` };
  }

  await prisma.instagramPost.update({
    where: { id },
    data: { status: "posted", postedAt: post.postedAt ?? new Date(), postingStartedAt: null },
  });

  revalidatePath("/admin/instagram");
  return {};
}

// ── Voting posts ──────────────────────────────────────────────────────────────

export async function createVotingPostAction(formData: FormData): Promise<{ error?: string }> {
  await requireAuth();

  const topic   = (formData.get("topic") as string)?.trim();
  const optionA = (formData.get("optionA") as string)?.trim();
  const optionB = (formData.get("optionB") as string)?.trim();
  const imageUrl = (formData.get("imageUrl") as string)?.trim();

  if (!topic || !optionA || !optionB || !imageUrl) {
    return { error: "All fields are required." };
  }

  try {
    const caption = await generateVotingCaption({ topic, optionA, optionB, imageUrl });
    await prisma.instagramPost.create({
      data: {
        type: "voting", productId: null, imageUrl, caption, status: "pending",
        mediaFingerprint: await fetchMediaFingerprint(imageUrl),
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: `Could not generate voting caption: ${msg}` };
  }

  revalidatePath("/admin/instagram");
  return {};
}

// ── Generate reels ────────────────────────────────────────────────────────────

/**
 * Make the reel cuts already uploaded count: for each film with no current
 * cut, look for one at its expected Blob URL and record it; then point queued
 * (pending/approved) reels that still post a plain film at that film's cut.
 *
 * Exists because the cuts are made on the Mac, where the production database
 * can't be reached (its URL is a sensitive Vercel variable), so
 * `npm run instagram:reel-cuts` may upload a cut without recording it.
 */
async function adoptUploadedCuts(
  films: { id: string; videoUrl: string; reelUrl: string | null }[]
): Promise<{ adopted: number; switched: number }> {
  const fileOf = (u: string) => u.split("?")[0];
  let adopted = 0;
  for (const film of films) {
    if (currentReelUrl(film)) continue;
    let url: string;
    try {
      url = expectedReelUrl(film.videoUrl);
    } catch {
      continue;
    }
    const res = await fetch(url, { method: "HEAD", cache: "no-store" }).catch(() => null);
    if (!res?.ok) continue;
    await prisma.makingOf.update({ where: { id: film.id }, data: { reelUrl: url } });
    film.reelUrl = url;
    adopted++;
  }

  let switched = 0;
  const queued = await prisma.instagramPost.findMany({
    where: { type: "reel", status: { in: ["pending", "approved"] } },
    select: { id: true, imageUrl: true },
  });
  for (const post of queued) {
    // Queued with the plain film, or with an earlier way of cutting it.
    const film = films.find(
      (f) => fileOf(f.videoUrl) === fileOf(post.imageUrl) || isCutOfFilm(f.videoUrl, post.imageUrl)
    );
    const cut = film && currentReelUrl(film);
    if (!cut || fileOf(cut) === fileOf(post.imageUrl)) continue;
    await prisma.instagramPost.update({
      where: { id: post.id },
      data: { imageUrl: cut, mediaFingerprint: await fetchMediaFingerprint(cut) },
    });
    switched++;
  }
  return { adopted, switched };
}

/**
 * Queue a reel for each visible, for-sale painting whose current making-of
 * film hasn't been queued as a reel yet (filmsToReel), as "pending". What is
 * posted is the film's reel cut: the finished painting for three seconds, then
 * the film at the site's 4:3 (lib/reel-intro.ts). A film with no current cut is
 * reported and left for `npm run instagram:reel-cuts`, rather than posted
 * without its opening. The caption is drafted to differ from the work's earlier
 * captions (its image post and earlier reels).
 */
export async function generateReelsAction(
  count: number = 6
): Promise<{ added: number; adopted?: number; switched?: number; error?: string }> {
  await requireAuth();

  const allFilms = await prisma.makingOf.findMany({
    select: { id: true, videoUrl: true, reelUrl: true },
  });
  const { adopted, switched } = await adoptUploadedCuts(allFilms);

  const [films, works, existing] = await Promise.all([
    prisma.makingOf.findMany({
      where: { visible: true, productId: { not: null } },
      orderBy: { sortOrder: "asc" },
      select: { productId: true, videoUrl: true, reelUrl: true },
    }),
    prisma.product.findMany({
      // Sold-out or hidden work never enters the queue, as for image posts.
      where: { type: DRAFTED_PRODUCT_TYPE, visible: true, soldOut: false },
    }),
    prisma.instagramPost.findMany({
      where: { productId: { not: null } },
      select: { productId: true, type: true, caption: true, imageUrl: true },
    }),
  ]);
  const workById = new Map(works.map((w) => [w.id, w]));
  const earlierCaptions = captionsByWork(existing);
  const candidates = filmsToReel(films, existing)
    .filter((f) => workById.has(f.productId!))
    .slice(0, count);

  let added = 0;
  const errors: string[] = [];
  for (const film of candidates) {
    const product = workById.get(film.productId!)!;
    const reelUrl = currentReelUrl(film);
    if (!reelUrl) {
      errors.push(`${product.title}: no reel cut yet (run npm run instagram:reel-cuts -- --commit)`);
      continue;
    }
    try {
      const caption = await generateCaption(
        {
          id: product.id,
          title: product.title,
          type: "painting",
          category: product.category,
          sizeType: product.sizeType,
          price: product.price,
          description: product.description,
          image: product.image,
        },
        earlierCaptions.get(product.id)
      ).then((c) => withSoundNudge(c));
      await prisma.instagramPost.create({
        data: {
          type: "reel",
          productId: product.id,
          imageUrl: reelUrl,
          caption,
          status: "pending",
          mediaFingerprint: await fetchMediaFingerprint(reelUrl),
        },
      });
      added++;
    } catch (err: unknown) {
      errors.push(`${product.title}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  revalidatePath("/admin/instagram");
  return errors.length ? { added, adopted, switched, error: errors.join("; ") } : { added, adopted, switched };
}

// ── Regenerate caption ────────────────────────────────────────────────────────

export async function regenerateCaptionAction(id: string): Promise<{ error?: string }> {
  await requireAuth();

  const post = await prisma.instagramPost.findUnique({ where: { id } });
  if (!post) return { error: "Post not found" };
  if (!post.productId) return { error: "Can only regenerate captions for product posts" };

  const product = await prisma.product.findUnique({ where: { id: post.productId } });
  if (!product) return { error: "Product not found" };

  // The work's other posts (its reels, or its image post): the new caption
  // must not repeat them.
  const others = await prisma.instagramPost.findMany({
    where: { productId: post.productId, id: { not: post.id } },
    select: { caption: true },
  });

  try {
    const caption = await generateCaption({
      id: product.id,
      title: product.title,
      type: product.type as "painting" | "photograph",
      category: product.category,
      sizeType: product.sizeType,
      price: product.price,
      description: product.description,
      image: product.image,
    }, others.map((o) => o.caption)).then((c) => captionForPost(post.type, c));
    // Re-baseline: the caption now describes the artwork as it is today, so
    // the fingerprint must move with it. Without this a post held back for a
    // stale caption would stay held even after being fixed.
    await prisma.instagramPost.update({
      where: { id },
      data: { caption, mediaFingerprint: await fetchMediaFingerprint(post.imageUrl) },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: `Claude error: ${msg}` };
  }

  revalidatePath("/admin/instagram");
  return {};
}

// ── Regenerate stale-priced captions ──────────────────────────────────────────

/**
 * Rewrites every queued caption whose quoted price range is out of date.
 *
 * Captions were drafted from a range built out of the sale floor and the
 * REGULAR ceiling — "CA$89–CA$435" for a work you can actually buy for
 * CA$89–279. Every queued caption carried it, approved ones included, and a
 * caption is published unedited. `captionPriceIsStale` is the filter, so this
 * is idempotent: run it until it reports nothing remaining, and it will never
 * rewrite a caption that is already correct.
 *
 * Batched because each caption is a Claude call and the whole queue would not
 * fit in one request. Status and schedule are left alone — an approved post
 * keeps its slot, it just stops quoting a price nobody can pay.
 *
 * Lives here rather than in a script because ANTHROPIC_API_KEY is
 * Production-only in Vercel; this runs in production, a local script can't.
 */
export async function regenerateStaleCaptionsAction(
  limit: number = 6
): Promise<{ fixed: number; remaining: number; error?: string }> {
  await requireAuth();

  const posts = await prisma.instagramPost.findMany({
    where: { status: { in: ["pending", "approved"] }, productId: { not: null } },
    orderBy: [
      { status: "asc" },
      { scheduledAt: { sort: "asc", nulls: "last" } },
      { createdAt: "asc" },
    ],
  });

  // Read the catalogue now, not from whatever queued the post — sizeType and
  // price are exactly the fields that drift.
  const ids = [...new Set(posts.map((p) => p.productId!))];
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } } })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));

  const stale = posts.filter((post) => {
    const product = byId.get(post.productId!);
    return product && captionPriceIsStale(post.caption, product.sizeType, product.price, product.type);
  });

  let fixed = 0;
  const errors: string[] = [];

  for (const post of stale.slice(0, Math.max(1, limit))) {
    const product = byId.get(post.productId!)!;
    try {
      const caption = await generateCaption({
        id: product.id,
        title: product.title,
        // A reel's caption is drafted from the painting, the same way
        // queue-reels.ts drafted it in the first place.
        type: product.type as "painting" | "photograph",
        category: product.category,
        sizeType: product.sizeType,
        price: product.price,
        description: product.description,
        image: product.image,
      }).then((c) => captionForPost(post.type, c));
      await prisma.instagramPost.update({
        where: { id: post.id },
        data: { caption, mediaFingerprint: await fetchMediaFingerprint(post.imageUrl) },
      });
      fixed++;
    } catch (e) {
      errors.push(`${post.productId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  revalidatePath("/admin/instagram");
  return {
    fixed,
    remaining: stale.length - fixed,
    error: errors.length > 0 ? errors.join("; ") : undefined,
  };
}
