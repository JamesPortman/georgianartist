/**
 * One-off (Dec 22, 2026): replace Mimi's painting and making-of film on
 * /commissions with Mimi v3: the Dec 18 colour fixes (she is a brown tabby
 * again, not orange), a plain black background with no grey swirls, and a
 * clean outline round the ears (--bg-guard / --bg-calm in the planner).
 * A copy of replace-commission-repaints.ts with Mimi v3's files.
 *
 * The painting goes to the private store under commissions/ (re-encoded with
 * prepareHomePhoto(), stamped with the artist's copyright), the film and its
 * still to the public store with a fresh random suffix, and the row is
 * repointed; nothing else on it changes. The old files are left for
 * scripts/prune-orphan-blobs.ts.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-commission-mimi-v3.ts [--dry-run]
 *
 * Safe to re-run: skipped once the film URL carries "mimi-r3-".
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
    key: "mimi-r3",
    image: path.join(WEB, "98 Mimi v3", "Mimi v3 - product image (D, 2400px).jpg"),
    poster: path.join(WEB, "98 Mimi v3", "mimi-v3-poster.jpg"),
    film: path.join(WEB, "98 Mimi v3", "Mimi v3 - making of.mp4"),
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
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing Mimi on /commissions with Mimi v3\n");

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
    // "mimi-r4-" and later are newer than this script's files (replace-commission-mimi-toned.ts)
    if (row.filmUrl?.includes(`${ex.key}-`) || /mimi-r[4-9]-/.test(row.filmUrl ?? "")) {
      console.log("   skip     already shows this repaint or a later one\n");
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
    const posterBlob = await put(`commissions/${ex.key}-poster.jpg`, poster, {
      access: "public",
      token: blobToken(),
      contentType: "image/jpeg",
      addRandomSuffix: true,
    });
    const filmBlob = await put(`commissions/${ex.key}-making-of.mp4`, film, {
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
