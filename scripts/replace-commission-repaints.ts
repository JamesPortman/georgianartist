/**
 * One-off (Dec 3, 2026): replace Mimi's and Duncan's paintings and making-of
 * films on /commissions with the repaints to the new standard (D process,
 * Inglis density, the Nov 28 fixes, impasto film with each one's own music).
 *
 * For each example:
 *   1. the painting: re-encoded with prepareHomePhoto() and stamped with the
 *      artist's copyright (as the admin does), to the private store under
 *      commissions/, served through /media; a new blur placeholder
 *   2. the film and its still: to the public store under commissions/ with a
 *      fresh random suffix (a new URL, so the CDN can't serve the old cut)
 *   3. the row repointed; nothing else on it changes (name, subject, size,
 *      source photo, order, visibility)
 *
 * The old files are left for scripts/prune-orphan-blobs.ts (releaseBlob()
 * would delete with the SDK's default token, which a script doesn't have).
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-commission-repaints.ts [--dry-run]
 *
 * Safe to re-run: an example whose film URL already carries "-r2-" is skipped.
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
    film: path.join(WEB, "22 Mimi", "Mimi - making of.mp4"),
  },
  {
    name: "Duncan",
    key: "duncan",
    image: path.join(WEB, "23 Duncan Puppy", "Duncan Puppy - product image (D, 2400px).jpg"),
    poster: path.join(WEB, "23 Duncan Puppy", "duncan-puppy-poster.jpg"),
    film: path.join(WEB, "23 Duncan Puppy", "Duncan Puppy - making of.mp4"),
  },
] as const;

/** True when the MP4's moov atom comes before its mdat, so playback starts on a small read. */
function isFaststart(file: string): boolean {
  const fd = fs.openSync(file, "r");
  const size = fs.fstatSync(fd).size;
  const boxes: string[] = [];
  let off = 0;
  try {
    while (off + 8 <= size && boxes.length < 8) {
      const b = Buffer.alloc(16);
      if (fs.readSync(fd, b, 0, 16, off) < 8) break;
      let len = b.readUInt32BE(0);
      const type = b.toString("latin1", 4, 8);
      if (len === 1) len = Number(b.readBigUInt64BE(8));
      else if (len === 0) len = size - off;
      if (len < 8) break;
      boxes.push(type);
      off += len;
    }
  } finally {
    fs.closeSync(fd);
  }
  const m = boxes.indexOf("moov");
  const d = boxes.indexOf("mdat");
  return m !== -1 && (d === -1 || m < d);
}

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

async function uploadImage(image: Buffer): Promise<string> {
  const privateToken = privateBlobToken();
  if (privateToken) {
    const blob = await put("commissions/example.jpg", image, {
      access: "private",
      token: privateToken,
      contentType: "image/jpeg",
      addRandomSuffix: true,
    });
    return mediaPath(blob.pathname);
  }
  const blob = await put("commissions/example.jpg", image, {
    access: "public",
    token: blobToken(),
    contentType: "image/jpeg",
    addRandomSuffix: true,
  });
  return blob.url;
}

async function main() {
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing Mimi and Duncan on /commissions\n");

  for (const ex of EXAMPLES) {
    console.log(ex.name);
    const missing = [ex.image, ex.poster, ex.film].filter((f) => !fs.existsSync(f));
    if (missing.length) {
      for (const f of missing) console.log(`!! missing ${f}`);
      process.exitCode = 1;
      continue;
    }
    if (!isFaststart(ex.film)) {
      console.log(`!! ${ex.film} is not faststart; re-encode with -movflags +faststart first`);
      process.exitCode = 1;
      continue;
    }
    const row = await prisma.commissionExample.findFirst({ where: { name: ex.name } });
    if (!row) {
      console.log(`!! no commission example named ${ex.name}`);
      process.exitCode = 1;
      continue;
    }
    if (row.filmUrl?.includes(`${ex.key}-r2-`)) {
      console.log("   skip     already shows the repaint\n");
      continue;
    }

    const image = embedCopyright(await prepareHomePhoto(fs.readFileSync(ex.image)));
    const blur = await sharp(image).resize(16).jpeg({ quality: 50 }).toBuffer();
    const blurDataURL = `data:image/jpeg;base64,${blur.toString("base64")}`;
    const poster = embedCopyright(fs.readFileSync(ex.poster)); // the still is the finished painting
    const film = fs.readFileSync(ex.film);
    console.log(`   image    ${(image.length / 1e6).toFixed(1)} MB  (metadata stripped, copyright stamped)`);
    console.log(`   poster   ${(poster.length / 1e6).toFixed(1)} MB`);
    console.log(`   film     ${(film.length / 1e6).toFixed(1)} MB  (faststart)`);
    if (DRY) {
      console.log("");
      continue;
    }

    const imageUrl = await uploadImage(image);
    const posterBlob = await put(`commissions/${ex.key}-r2-poster.jpg`, poster, {
      access: "public",
      token: blobToken(),
      contentType: "image/jpeg",
      addRandomSuffix: true,
    });
    const filmBlob = await put(`commissions/${ex.key}-r2-making-of.mp4`, film, {
      access: "public",
      token: blobToken(),
      contentType: "video/mp4",
      addRandomSuffix: true,
      multipart: true,
    });
    await prisma.commissionExample.update({
      where: { id: row.id },
      data: { image: imageUrl, blurDataURL, filmUrl: filmBlob.url, filmPosterUrl: posterBlob.url },
    });
    console.log(`   update   ${row.id}`);
    console.log(`            image ${imageUrl}`);
    console.log(`            film  ${filmBlob.url}`);
    console.log(`   old      ${row.image}, ${row.filmUrl} (left for prune-orphan-blobs.ts)\n`);
  }
  console.log("Done. /commissions shows it within the hour, or at once after Refresh site in the admin.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
