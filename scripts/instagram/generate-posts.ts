/**
 * CLI script to bulk-generate Instagram post captions from the live DB.
 * Runs outside of Next.js — uses dotenv to load .env.local.
 *
 * Usage:
 *   npx tsx scripts/instagram/generate-posts.ts [count]
 *
 * Example:
 *   npx tsx scripts/instagram/generate-posts.ts 9   # generate 9 posts
 *
 * The script adds "pending" posts to the InstagramPost table.
 * Then visit /admin/instagram to review and approve them.
 */

import { captionsByWork, DRAFTED_PRODUCT_TYPE, worksWithImagePost } from "../../lib/instagram-policy";
import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });

import { PrismaClient } from "@prisma/client";
import { assertDatabaseAllowed } from "../../lib/db-guard";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  absoluteImageUrl,
  fetchMediaFingerprint,
  generateCaption,
} from "../../lib/instagram";
import type { PostProductData } from "../../lib/instagram";

const dbUrl = process.env.DATABASE_URL!;
const adapter = /neon\.tech/i.test(dbUrl)
  ? new PrismaNeonHttp(dbUrl, {})
  : new PrismaPg({ connectionString: dbUrl });
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({ adapter });

async function main() {
  const count = parseInt(process.argv[2] ?? "6", 10);
  if (isNaN(count) || count < 1) {
    console.error("Usage: npx tsx scripts/instagram/generate-posts.ts [count]");
    process.exit(1);
  }

  console.log(`\nGenerating ${count} Instagram post captions…\n`);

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

  console.log(`Found ${candidates.length} paintings to use.`);

  let added = 0;
  for (const product of candidates) {
    process.stdout.write(`  → "${product.title}"… `);
    try {
      const data: PostProductData = {
        id: product.id,
        title: product.title,
        type: product.type as "painting" | "photograph",
        category: product.category,
        sizeType: product.sizeType,
        price: product.price,
        description: product.description,
        image: product.image,
      };
      const caption  = await generateCaption(data, earlierCaptions.get(product.id));
      const imageUrl = absoluteImageUrl(product.image);

      await prisma.instagramPost.create({
        data: {
          type: product.type,
          productId: product.id,
          imageUrl,
          caption,
          status: "pending",
          mediaFingerprint: await fetchMediaFingerprint(imageUrl),
        },
      });
      console.log("✓");
      added++;
    } catch (err: unknown) {
      console.log(`✗  ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log(`\nDone. Added ${added}/${count} posts. Visit /admin/instagram to approve.\n`);
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
