/**
 * One-off (Dec 22, 2026): add Council Beach Sunrise to the catalogue as a new
 * painting. It is a different picture from Council Beach (the wide panorama):
 * the same beach from another photograph, at sunrise, in 4:3.
 *
 * The row is created HIDDEN (visible: false), so nothing goes on sale until
 * the owner has read the listing in the admin and ticked Visible. The standard
 * landscape sizes and prices apply (sizeType "landscape": 12 x 16, 18 x 24,
 * 24 x 32 in). Category and map coordinates are copied from Council Beach.
 * Its making-of film is not published here: a film is shown on /making-of as
 * soon as it exists, and would link to a hidden page.
 *
 * The image is the impasto rendering of Council Beach Sunrise v5, stamped with
 * the artist's copyright and stored as the admin stores an upload (the private
 * store when it exists, served through /media).
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/add-council-beach-sunrise.ts [--dry-run]
 *
 * Safe to re-run: if the product already exists, nothing is uploaded or written.
 */

import dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });
import fs from "node:fs";
import sharp from "sharp";
import { put } from "@vercel/blob";
import { PrismaClient } from "@prisma/client";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertDatabaseAllowed } from "../lib/db-guard";
import { embedCopyright } from "../lib/image-copyright";
import { mediaPath, privateBlobToken } from "../lib/private-blob";
import { standardPrice } from "../lib/product-utils";
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const FILE = "/Users/jportman/Documents/To make paintings/Impasto product images/council-beach-sunrise.jpg";

const ID = "council-beach-sunrise";
const SIBLING = "council-beach"; // category and map coordinates come from here
const SIZE_TYPE = "landscape";
const TITLE = "Council Beach Sunrise";
const DESCRIPTION =
  "First light over the frozen shore at Council Beach: a peach and lavender sky above the snow-streaked escarpment, and blue shadows lying across the ice.";

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

async function upload(pathname: string, body: Buffer): Promise<string> {
  const privateToken = privateBlobToken();
  const opts = { contentType: "image/jpeg", addRandomSuffix: true } as const;
  if (privateToken) return mediaPath((await put(pathname, body, { access: "private", token: privateToken, ...opts })).pathname);
  return (await put(pathname, body, { access: "public", token: blobToken(), ...opts })).url;
}

async function main() {
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : `Adding ${TITLE} to the catalogue (hidden)\n`);

  if (await prisma.product.findUnique({ where: { id: ID } })) {
    console.log(`   skip     ${ID} (already in the catalogue)`);
    return;
  }
  // A slug is never both current and retired, and a new id avoids both.
  const taken =
    (await prisma.product.findFirst({ where: { slug: ID } })) ??
    (await prisma.productSlug.findFirst({ where: { slug: ID } }));
  if (taken) {
    console.log(`!! "${ID}" is already another work's current or retired slug; nothing written`);
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(FILE)) {
    console.log(`!! missing ${FILE}`);
    process.exitCode = 1;
    return;
  }
  const sibling = await prisma.product.findUnique({ where: { id: SIBLING } });
  if (!sibling) {
    console.log(`!! no product "${SIBLING}" to copy the category and coordinates from; nothing written`);
    process.exitCode = 1;
    return;
  }

  const raw = fs.readFileSync(FILE);
  const meta = await sharp(raw).metadata();
  const image = embedCopyright(raw);
  const blur = await sharp(raw).resize(16).jpeg({ quality: 50 }).toBuffer();
  const price = standardPrice(SIZE_TYPE);
  console.log(`   create   ${ID}  (painting, ${SIZE_TYPE}, from CA$${price}, ${sibling.category}, hidden)`);
  console.log(`   image    ${meta.width}x${meta.height}  ${(image.length / 1e6).toFixed(1)} MB`);
  if (DRY) return;

  const stored = await upload(`paintings/${ID}-impasto-r4.jpg`, image);
  const max = await prisma.product.aggregate({ where: { type: "painting" }, _max: { sortOrder: true } });
  await prisma.product.create({
    data: {
      id: ID,
      type: "painting",
      title: TITLE,
      image: stored,
      category: sibling.category,
      sizeType: SIZE_TYPE,
      price,
      description: DESCRIPTION,
      blurDataURL: `data:image/jpeg;base64,${blur.toString("base64")}`,
      inspirationLat: sibling.inspirationLat,
      inspirationLng: sibling.inspirationLng,
      isNew: true,
      onSale: false,
      soldOut: false,
      visible: false,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
    },
  });
  console.log(`            -> ${stored}`);
  console.log("\nDone. It is hidden: open it in the admin, check the listing, then tick Visible.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
