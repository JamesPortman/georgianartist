/**
 * One-off (Dec 27, 2026): list Council Beach (the wide panorama) again. Its
 * first listing was removed from the catalogue before Dec 22; since then it has
 * been repainted (a clean horizon and ridge, the sky's own blue) and filmed.
 *
 * The row is created HIDDEN (visible: false), so nothing goes on sale until
 * the owner has read the listing in the admin and ticked Visible. It takes back
 * its old id, so its making-of film (productId "council-beach") links to it as
 * soon as it is visible. The standard panoramic sizes and prices apply
 * (10 x 20, 12 x 24, 20 x 40 in, height first). Category and map coordinates
 * are those of its first listing (data/products.ts).
 *
 * The image is the impasto rendering of Council Beach v3, stamped with the
 * artist's copyright and stored as the admin stores an upload (the private
 * store when it exists, served through /media). It carries the "-impasto-r4"
 * tag that scripts/replace-product-images-impasto.ts expects, so that script
 * leaves it alone.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/add-council-beach.ts [--dry-run]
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
const FILE = "/Users/jportman/Documents/To make paintings/Impasto product images/council-beach.jpg";

const ID = "council-beach";
const CATEGORY = "Georgian Bay";
const LAT = 44.540863;
const LNG = -80.407364;
const SIZE_TYPE = "panoramic";
const TITLE = "Council Beach";
const DESCRIPTION =
  "Midwinter at Council Beach: snow and broken ice reaching out to a band of open water, with the dark, snow-streaked escarpment rising under a wide blue sky.";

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
  const raw = fs.readFileSync(FILE);
  const meta = await sharp(raw).metadata();
  const image = embedCopyright(raw);
  const blur = await sharp(raw).resize(16).jpeg({ quality: 50 }).toBuffer();
  const price = standardPrice(SIZE_TYPE);
  console.log(`   create   ${ID}  (painting, ${SIZE_TYPE}, from CA$${price}, ${CATEGORY}, hidden)`);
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
      category: CATEGORY,
      sizeType: SIZE_TYPE,
      price,
      description: DESCRIPTION,
      blurDataURL: `data:image/jpeg;base64,${blur.toString("base64")}`,
      inspirationLat: LAT,
      inspirationLng: LNG,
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
