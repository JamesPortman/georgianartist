/**
 * One-off (Dec 26, 2026): replace Duncan's making-of film on /commissions with
 * the same film cut again so its first seconds show no bare canvas at the
 * edges (every frame is trimmed the way the painting is). Same painting
 * (Duncan v3), same 56 seconds, drawing and music, so his picture and the
 * film's still stay as they are.
 *
 * 27 Dec 2026, before it was ever run: the file is now the same clean-edge cut
 * with its sound raised 3.6 dB to match the other films (picture untouched).
 *
 * Uploads to the public store under commissions/ with a fresh random suffix
 * (a new URL, so the CDN can't serve the old cut) and repoints the row. The
 * old film is left for scripts/prune-orphan-blobs.ts. A copy of
 * replace-commission-film-mimi-drawing.ts with Duncan's file.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-commission-film-duncan-clean-edge.ts [--dry-run]
 *
 * Safe to re-run: it does nothing once the film URL carries
 * "duncan-r4-clean-edge". That name still holds "duncan-r4-", so
 * replace-commission-duncan-v3.ts goes on skipping him too, rather than
 * putting the older cut back.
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
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const FILM =
  "/Users/jportman/Documents/To make paintings/Detail repaints - D process/website/186 Sound evened Dec 27/Duncan Puppy v3 - making of.mp4";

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
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing Duncan's making-of film\n");
  if (!fs.existsSync(FILM)) {
    console.log(`!! missing ${FILM}`);
    process.exitCode = 1;
    return;
  }
  if (!isFaststart(FILM)) {
    console.log(`!! ${FILM} is not faststart; re-encode with -movflags +faststart first`);
    process.exitCode = 1;
    return;
  }
  const row = await prisma.commissionExample.findFirst({ where: { name: "Duncan" } });
  if (!row) {
    console.log("!! no commission example named Duncan");
    process.exitCode = 1;
    return;
  }
  if (/duncan-r[5-9]-/.test(row.filmUrl ?? "")) {
    console.log("   skip     Duncan already shows a later version");
    return;
  }
  if (!row.filmUrl?.includes("duncan-r4-")) {
    // The film ends on Duncan v3, so the page must already show that painting.
    console.log("!! Duncan v3 is not on the page yet: run scripts/replace-commission-duncan-v3.ts first");
    process.exitCode = 1;
    return;
  }
  if (row.filmUrl?.includes("duncan-r4-clean-edge")) {
    console.log("   skip     Duncan already shows the clean-edge cut");
    return;
  }
  const film = fs.readFileSync(FILM);
  console.log(`   film     ${(film.length / 1e6).toFixed(1)} MB  (faststart)`);
  if (DRY) return;

  const filmBlob = await put("commissions/duncan-r4-clean-edge-making-of.mp4", film, {
    access: "public",
    token: blobToken(),
    contentType: "video/mp4",
    addRandomSuffix: true,
    multipart: true,
  });
  await prisma.commissionExample.update({
    where: { id: row.id },
    data: { filmUrl: filmBlob.url },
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
