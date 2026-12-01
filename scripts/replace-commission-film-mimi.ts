/**
 * One-off (Nov 30, 2026): replace Mimi's making-of film on /commissions with
 * the impasto cut (every stroke lit with its relief as it goes down, ending on
 * the print), and its still with the film's last frame.
 *
 * Uploads to the public store under commissions/ with a fresh random suffix
 * (a new URL, so the CDN can't serve the old cut) and repoints the row. The
 * old film and still are left for scripts/prune-orphan-blobs.ts: releaseBlob()
 * would delete with the SDK's default token, which a script doesn't have
 * (scripts/blob-token.ts).
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-commission-film-mimi.ts [--dry-run]
 *
 * Safe to re-run: it does nothing if Mimi's film is already this cut
 * (recognised by the "mimi-impasto" name in its URL).
 */

import dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });
import fs from "node:fs";
import { put } from "@vercel/blob";
import { PrismaClient } from "@prisma/client";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertDatabaseAllowed } from "../lib/db-guard";
import { embedCopyright } from "../lib/image-copyright";
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const DIR = "/Users/jportman/Documents/To make paintings/Impasto films/web";
const FILM = `${DIR}/Mimi - making of.mp4`;
const POSTER = `${DIR}/posters/mimi-poster.jpg`;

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

async function main() {
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing Mimi's making-of film\n");
  for (const f of [FILM, POSTER]) {
    if (!fs.existsSync(f)) {
      console.log(`!! missing ${f}`);
      process.exitCode = 1;
      return;
    }
  }
  if (!isFaststart(FILM)) {
    console.log(`!! ${FILM} is not faststart; re-encode with -movflags +faststart first`);
    process.exitCode = 1;
    return;
  }
  const row = await prisma.commissionExample.findFirst({ where: { name: "Mimi" } });
  if (!row) {
    console.log("!! no commission example named Mimi");
    process.exitCode = 1;
    return;
  }
  if (row.filmUrl?.includes("mimi-impasto")) {
    console.log("   skip     Mimi already shows the impasto cut");
    return;
  }
  const film = fs.readFileSync(FILM);
  const poster = embedCopyright(fs.readFileSync(POSTER)); // the still is the finished painting
  console.log(`   film     ${(film.length / 1e6).toFixed(1)} MB  (faststart)`);
  console.log(`   poster   ${(poster.length / 1e6).toFixed(1)} MB`);
  if (DRY) return;

  const posterBlob = await put("commissions/mimi-impasto-poster.jpg", poster, {
    access: "public",
    token: blobToken(),
    contentType: "image/jpeg",
    addRandomSuffix: true,
  });
  const filmBlob = await put("commissions/mimi-impasto-making-of.mp4", film, {
    access: "public",
    token: blobToken(),
    contentType: "video/mp4",
    addRandomSuffix: true,
    multipart: true,
  });
  await prisma.commissionExample.update({
    where: { id: row.id },
    data: { filmUrl: filmBlob.url, filmPosterUrl: posterBlob.url },
  });
  console.log(`   update   ${row.id}: ${filmBlob.url}`);
  console.log(`   old cut  ${row.filmUrl} (left for prune-orphan-blobs.ts)`);
  console.log("\nDone. /commissions shows it within the hour, or at once after Refresh site in the admin.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
