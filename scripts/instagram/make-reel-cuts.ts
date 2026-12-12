/**
 * Give every published making-of film its reel cut — the finished painting
 * held for three seconds, then the film, with the soundtrack from the first
 * frame — and point any queued reel at it.
 *
 * Usage:
 *   npm run instagram:reel-cuts                 # dry run: lists what it would do
 *   npm run instagram:reel-cuts -- --commit     # cuts, uploads, updates the rows
 *   npm run instagram:reel-cuts -- --commit --id lora-bay
 *
 * Needs ffmpeg/ffprobe, BLOB_READ_WRITE_TOKEN and DATABASE_URL (.env.local).
 *
 * A film whose reelUrl was cut from its current file is skipped, so this is
 * safe to re-run. New films get their cut from scripts/publish-films.ts as
 * they are published; this script is for the ones published before that, and
 * for any whose cut failed there.
 *
 * Queued reels (pending or approved) that still post the plain film, or a cut
 * made an earlier way (lib/reel-intro.ts), are switched to the current cut, keeping their caption and schedule, and their media
 * fingerprint is re-read so the publisher's repaint check compares against the
 * cut. Posted and skipped reels are left alone.
 */

import * as dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertDatabaseAllowed } from "../../lib/db-guard";
import { fetchMediaFingerprint } from "../../lib/instagram";
import { currentReelUrl, isCutOfFilm } from "../../lib/reel-intro";
import { publishReelCut } from "../reel-cut";

const COMMIT = process.argv.includes("--commit");
const idArg = process.argv.indexOf("--id");
const ONLY = idArg !== -1 ? process.argv[idArg + 1] : undefined;

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed();
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

const fileOf = (u: string) => u.split("?")[0];

async function download(from: string, to: string) {
  const res = await fetch(from);
  if (!res.ok) throw new Error(`GET ${from}: ${res.status}`);
  fs.writeFileSync(to, Buffer.from(await res.arrayBuffer()));
}

async function main() {
  if (COMMIT && !process.env.BLOB_READ_WRITE_TOKEN) {
    console.error("BLOB_READ_WRITE_TOKEN is not set — check .env.local. Nothing done.");
    process.exit(1);
  }
  console.log(COMMIT ? "Making reel cuts\n" : "DRY RUN — nothing cut, uploaded or written (pass --commit)\n");

  const films = await prisma.makingOf.findMany({
    where: ONLY ? { id: ONLY } : {},
    orderBy: { sortOrder: "asc" },
  });
  if (ONLY && films.length === 0) {
    console.error(`No film with id ${ONLY}`);
    process.exit(1);
  }

  let cut = 0, skipped = 0, failed = 0, switched = 0;
  for (const film of films) {
    let reelUrl = currentReelUrl(film);
    if (reelUrl) {
      console.log(`   has cut  ${film.id}`);
      skipped++;
    } else if (!film.posterUrl) {
      console.log(`!! ${film.id}: no poster, so no finished painting to open on — skipped`);
      failed++;
      continue;
    } else if (!COMMIT) {
      console.log(`   would cut ${film.id}`);
      cut++;
    } else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `reel-${film.id}-`));
      const filmPath = path.join(dir, "film.mp4");
      const posterPath = path.join(dir, "poster.jpg");
      try {
        await download(film.videoUrl, filmPath);
        await download(film.posterUrl, posterPath);
        reelUrl = await publishReelCut({ filmPath, posterPath, videoUrl: film.videoUrl });
        await prisma.makingOf.update({ where: { id: film.id }, data: { reelUrl } });
        console.log(`   cut      ${film.id} -> ${reelUrl}`);
        cut++;
      } catch (e) {
        console.log(`!! ${film.id}: ${e instanceof Error ? e.message : String(e)}`);
        failed++;
        continue;
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    // Queued reels still posting this film without its opening still, or an
    // earlier way of cutting it.
    const queued = await prisma.instagramPost.findMany({
      where: { type: "reel", status: { in: ["pending", "approved"] } },
      select: { id: true, status: true, imageUrl: true },
    });
    const stale = (u: string) =>
      fileOf(u) === fileOf(film.videoUrl) ||
      (isCutOfFilm(film.videoUrl, u) && (!reelUrl || fileOf(u) !== fileOf(reelUrl)));
    for (const post of queued.filter((p) => stale(p.imageUrl))) {
      if (!COMMIT || !reelUrl) {
        console.log(`            would switch queued reel ${post.id.slice(0, 8)} (${post.status}) to the cut`);
        continue;
      }
      await prisma.instagramPost.update({
        where: { id: post.id },
        data: { imageUrl: reelUrl, mediaFingerprint: await fetchMediaFingerprint(reelUrl) },
      });
      console.log(`            switched queued reel ${post.id.slice(0, 8)} (${post.status}) to the cut`);
      switched++;
    }
  }

  console.log(`\n${COMMIT ? "cut" : "would cut"} ${cut}, already cut ${skipped}, failed ${failed}${COMMIT ? `, queued reels switched ${switched}` : ""}`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
