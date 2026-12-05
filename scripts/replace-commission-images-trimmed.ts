/**
 * One-off (Dec 5, 2026): Mimi's and Duncan's paintings on /commissions from the
 * edge-trimmed files.
 *
 * Rebelle leaves a strip of bare canvas at the edge of every painting; the
 * painting files are now trimmed (rebelle/edge_trim.py) and the still and the
 * image were remade from them. The films are unchanged: they keep their r2
 * cuts. For each example:
 *   1. the painting: re-encoded with prepareHomePhoto() and stamped with the
 *      artist's copyright (as the admin does), to the private store under
 *      commissions/, served through /media; a new blur placeholder
 *   2. the film's still (the finished painting, shown in place of the image):
 *      to the public store under commissions/ with a fresh random suffix, so
 *      the CDN can't serve the old one
 *   3. the row repointed (image, blurDataURL, filmPosterUrl); nothing else changes
 *
 * The old files are left for scripts/prune-orphan-blobs.ts.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-commission-images-trimmed.ts [--dry-run]
 *
 * Safe to re-run: an example whose still already carries "-r3-" is skipped.
 */

import dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { put } from "@vercel/blob";
import { PrismaClient } from "@prisma/client";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertDatabaseAllowed } from "../lib/db-guard";
import { embedCopyright } from "../lib/image-copyright";
import { prepareHomePhoto } from "../lib/home-photo";
import { mediaPath, privateBlobToken } from "../lib/private-blob";
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const WEB = "/Users/jportman/Documents/To make paintings/Detail repaints - D process/website";

const EXAMPLES = [
  {
    name: "Mimi",
    key: "mimi",
    image: path.join(WEB, "22 Mimi", "Mimi - product image (D, 2400px).jpg"),
    poster: path.join(WEB, "22 Mimi", "mimi-poster.jpg"),
  },
  {
    name: "Duncan",
    key: "duncan",
    image: path.join(WEB, "23 Duncan Puppy", "Duncan Puppy - product image (D, 2400px).jpg"),
    poster: path.join(WEB, "23 Duncan Puppy", "duncan-puppy-poster.jpg"),
  },
] as const;

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

async function uploadImage(key: string, image: Buffer): Promise<string> {
  const opts = { contentType: "image/jpeg", addRandomSuffix: true } as const;
  const privateToken = privateBlobToken();
  if (privateToken) {
    return mediaPath((await put(`commissions/${key}-r3.jpg`, image, { access: "private", token: privateToken, ...opts })).pathname);
  }
  return (await put(`commissions/${key}-r3.jpg`, image, { access: "public", token: blobToken(), ...opts })).url;
}

async function main() {
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing Mimi's and Duncan's paintings with the edge-trimmed files\n");

  for (const ex of EXAMPLES) {
    console.log(ex.name);
    const missing = [ex.image, ex.poster].filter((f) => !fs.existsSync(f));
    if (missing.length) {
      for (const f of missing) console.log(`!! missing ${f}`);
      process.exitCode = 1;
      continue;
    }
    const row = await prisma.commissionExample.findFirst({ where: { name: ex.name } });
    if (!row) {
      console.log(`!! no commission example named ${ex.name}`);
      process.exitCode = 1;
      continue;
    }
    if (row.filmPosterUrl?.includes(`${ex.key}-r3-`)) {
      console.log("   skip     already shows the trimmed painting\n");
      continue;
    }

    const image = embedCopyright(await prepareHomePhoto(fs.readFileSync(ex.image)));
    const blur = await sharp(image).resize(16).jpeg({ quality: 50 }).toBuffer();
    const blurDataURL = `data:image/jpeg;base64,${blur.toString("base64")}`;
    const poster = embedCopyright(fs.readFileSync(ex.poster)); // the still is the finished painting
    console.log(`   image    ${(image.length / 1e6).toFixed(1)} MB  (metadata stripped, copyright stamped)`);
    console.log(`   poster   ${(poster.length / 1e6).toFixed(1)} MB`);
    if (DRY) {
      console.log("");
      continue;
    }

    const imageUrl = await uploadImage(ex.key, image);
    const posterBlob = await put(`commissions/${ex.key}-r3-poster.jpg`, poster, {
      access: "public",
      token: blobToken(),
      contentType: "image/jpeg",
      addRandomSuffix: true,
    });
    await prisma.commissionExample.update({
      where: { id: row.id },
      data: { image: imageUrl, blurDataURL, filmPosterUrl: posterBlob.url },
    });
    console.log(`   update   ${row.id}`);
    console.log(`            image  ${imageUrl}`);
    console.log(`            still  ${posterBlob.url}`);
    console.log(`   old      ${row.image}, ${row.filmPosterUrl} (left for prune-orphan-blobs.ts)\n`);
  }
  console.log("Done. /commissions shows it within the hour, or at once after Refresh site in the admin.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
