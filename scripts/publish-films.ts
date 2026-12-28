/**
 * Publish the finished making-of films: upload each mp4 and its poster to
 * Vercel Blob, then create the MakingOf row the live site reads.
 *
 * Run with:  npx tsx scripts/publish-films.ts [--dry-run]
 *
 * Each film also gets its reel cut for Instagram — the finished painting held
 * for three seconds, then the film (lib/reel-intro.ts) — uploaded beside it and
 * stored as reelUrl. A cut that fails is reported, not fatal: the film still
 * publishes, and `npm run instagram:reel-cuts -- --commit` makes the cut later.
 *
 * Safe to re-run: a film already in the database is skipped, so nothing is
 * uploaded twice. Writes are single statements (create), never createMany,
 * because the Neon HTTP adapter cannot batch outside a transaction.
 */

import dotenv from "dotenv";
// Next.js loads .env.local automatically; a plain tsx script does not, and the
// blob token lives there. Load both, .env.local winning.
dotenv.config();
dotenv.config({ path: ".env.local", override: true });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { assertDatabaseAllowed } from "../lib/db-guard";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { put } from "@vercel/blob";
import { blobToken } from "./blob-token";
import { posterSizes } from "../data/making-of-poster-sizes";
import { publishReelCut } from "./reel-cut";

const DRY = process.argv.includes("--dry-run");
const VIDEO_DIR = "/Users/jportman/Documents/To make paintings/Final Videos";

/** Top-level MP4 box order, enough of it to see whether moov comes before mdat. */
function topLevelBoxes(file: string, limit = 6): string[] {
  const fd = fs.openSync(file, "r");
  const size = fs.fstatSync(fd).size;
  const out: string[] = [];
  let off = 0;
  try {
    while (off + 8 <= size && out.length < limit) {
      const b = Buffer.alloc(16);
      if (fs.readSync(fd, b, 0, 16, off) < 8) break;
      let len = b.readUInt32BE(0);
      const type = b.toString("latin1", 4, 8);
      if (!/^[\x20-\x7e]{4}$/.test(type)) break;
      if (len === 1) len = Number(b.readBigUInt64BE(8));
      else if (len === 0) len = size - off;
      if (len < 8) break;
      out.push(type);
      off += len;
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}

const isFaststart = (boxes: string[]) => {
  const m = boxes.indexOf("moov");
  const d = boxes.indexOf("mdat");
  return m !== -1 && (d === -1 || m < d);
};

/**
 * Return a copy of the film with its moov atom at the front, remuxing if it
 * isn't already there.
 *
 * The editor writes moov last, which means a player that wants the duration has
 * to read to the end of a 10-30MB file before it can show anything. Seventeen
 * of the first twenty-two films shipped that way, and that — with stills that
 * were fetched whatever `preload` said — is how a 444MB Blob store billed
 * 9.11GB of transfer in a month.
 *
 * `-c copy` is a stream copy: containers are rewritten, pixels are not touched.
 */
function faststartCopy(videoPath: string, id: string): { path: string; remuxed: boolean } {
  if (isFaststart(topLevelBoxes(videoPath))) return { path: videoPath, remuxed: false };

  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "faststart-")), `${id}.mp4`);
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-i", videoPath, "-c", "copy", "-movflags", "+faststart", out]);

  const boxes = topLevelBoxes(out);
  if (!isFaststart(boxes)) {
    throw new Error(`${id}: remux did not put moov first (${boxes.join(" ")}) — refusing to upload`);
  }
  return { path: out, remuxed: true };
}

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url)
    ? new PrismaNeonHttp(url, {})
    : new PrismaPg({ connectionString: url }),
});

type Film = {
  id: string;
  title: string;
  file: string;
  productId: string | null;
  description: string;
  /** rounded runtime — The Grotto is trimmed to 54s so its music and picture end together */
  seconds: number;
  /** re-upload over an already-published film (a re-rendered painting); the row keeps its id and sort order */
  replace?: boolean;
  /**
   * Cut number for a replacement, used in the blob path (`<id>-v<n>`). Bump it on
   * every re-render: reusing a path means the CDN keeps serving the old cut.
   * Defaults to 2, which is what every earlier replacement used.
   */
  version?: number;
};

// Northwinds Beach returned to the catalogue on 8 Sep 2026 (repainted), so its
// film is published with the rest.
const FILMS: Film[] = [
  {
    id: "manitoulin-island",
    title: "Manitoulin Island",
    file: "Manitoulin Island - making of.mp4",
    productId: "manitoulin-island",
    description:
      "The long view over the North Channel from the Manitoulin escarpment, opened from one patch of the middle and worked outward area by area, the blue channel and the far hills filled in behind, and the dark treeline and the foreground scrub left to the last passes.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 3 Dec 2026: the film had no soundtrack; now has its own music, made for it.
    // 5 Dec 2026: repainted to the full standard (Inglis density, the Nov 28 fixes,
    // edge-trimmed) and filmed in impasto from the new painting, with its own music.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 21 Dec 2026: repainted with the Dec 18 colour fixes (sky, lake and white water keep the
    // photo's own colour instead of a pastel or lilac tint) on the flat brush, and filmed in
    // impasto from the new painting.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted: the far hills keep one clean ridge against the sky and a grey smudge on
    // the lake is gone. Filmed in impasto from the new painting, opening on the same chalk drawing.
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: repainted so the far hills keep the photograph's own blue (they had come out bluer),
    // and filmed in impasto from the new painting. The film no longer shows bare canvas at its edges.
    // 11: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 12: unused by any earlier cut, so the CDN can't serve an old file.
    version: 12, // published 27 Dec 2026
  },
  {
    id: "northwinds-beach",
    title: "Northwinds Beach",
    file: "Northwinds Beach - making of.mp4",
    productId: "northwinds-beach",
    description:
      "A wave breaking on the wet sand at Northwinds Beach at dusk, the crest set down first and the shore worked out from it, the open water filled in behind, and the dark face of the wave and its foam held back until the end.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 3 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting,
    // with its own music (it never had a soundtrack before).
    // 20 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026 (evening): repainted so no stroke crosses the horizon, which now reads as one clean
    // line, and filmed in impasto from the new painting, opening on the same chalk drawing.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled, and the music slowed about 4% so it no
    // longer stops 2.3 s before the picture (picture untouched).
    // 11: unused by any earlier cut, so the CDN can't serve an old file.
    version: 11, // published 27 Dec 2026
  },
  {
    id: "beaver-river-access",
    title: "Beaver River Access",
    file: "Beaver River Access - making of.mp4",
    productId: "beaver-river-access",
    description:
      "The lily-pad pool at the Beaver River access point, worked from the back forward: the trunks and far bank first, the sunlit grass along the shore after them, and the pads floated on the water in the last passes.",
    seconds: 56,
    // Nov 2026: repainted and re-filmed by hand; published at -v3.
    // 4 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 7: past every earlier cut (-v3, -v5), so the CDN can't serve an old file.
    // 19 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 25 Dec 2026
  },
  {
    id: "blue-mountain-sunset",
    title: "Blue Mountain Sunset",
    file: "Blue Mountain Sunset - making of.mp4",
    productId: "blue-mountain-sunset-painting",
    description:
      "A bank of altocumulus catching the last light over Blue Mountain, begun in two places at once — the burning cloud above and the pale band beneath it — and worked toward each other, the dark cloud bodies and their lit edges built up in the last passes.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 5 Dec 2026: repainted to the full standard (Inglis density, the Nov 28 fixes,
    // edge-trimmed) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v5), so the CDN can't serve an old file.
    // 24 Dec 2026: repainted with the Dec 18 colour fixes and the photo's own strength of colour (the
    // cloud had come out stronger than the photograph), and filmed in impasto from the new painting, now
    // opening on a chalk drawing of the composition.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    version: 9, // published 27 Dec 2026
  },
  {
    id: "bruce-trail-grey-highlands",
    title: "Bruce Trail in the Grey Highlands",
    file: "Bruce Trail in the Grey Highlands - making of.mp4",
    productId: "bruce-trail",
    description:
      "A cascade over moss-covered boulders in the Grey Highlands in raised paint: the mossy rocks massed in first, then the white water run over them and the ferns and foreground stones last, every stroke catching the light as it goes down.",
    seconds: 56,
    // Nov 2026: repainted with the D settings and re-filmed by hand; published at -v3.
    // 2 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v3), so the CDN can't serve an old file.
    // 21 Dec 2026: repainted with the Dec 18 colour fixes (white water, cloud and grey rock keep
    // the photo's own colour instead of a lilac or teal tint) on the flat brush, and filmed in
    // impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again with a quicker opening and a chalk drawing of
    // the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    version: 9, // published 25 Dec 2026
  },
  {
    id: "bruce-trail-epping",
    title: "Bruce Trail at Epping",
    file: "Bruce Trail at Epping - making of.mp4",
    productId: "bruce-trail-epping",
    description:
      "Snow-laden cedars along the Bruce Trail at Epping, the snow laid in first as broad pale masses from the open foreground up into the boughs, then the dark trunks drawn up through it and the blue sky opened in the gaps between them.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 19 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted: no stray strokes of tree colour in the open sky or on the snow, and the
    // twig lying on the snow is painted as a twig. Filmed in impasto from the new painting, opening on
    // the same chalk drawing.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "local-farm-sunflowers",
    title: "Local Farm",
    file: "Local Farm Sunflowers - making of.mp4",
    productId: "local-farm-painting",
    description:
      "The sunflower fence line in Simcoe County, opened in two places at once — the clouds across the top and the green field below — and worked until they meet at the band of flower heads, with the barn, the silo and the trees brought out of the sky late and the fence posts drawn in at the end.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 21 Dec 2026: repainted with the Dec 18 colour fixes (white water, cloud and grey rock keep
    // the photo's own colour instead of a lilac or teal tint) on the flat brush, and filmed in
    // impasto from the new painting.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again with a quicker opening and a chalk drawing of
    // the composition before the painting starts.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted without the stray brown stroke in the sky, and filmed in impasto from the
    // new painting, opening on the same chalk drawing.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 26 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: cut again; the last cut greyed a little of the white cloud at the right edge.
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "peasemarsh",
    title: "Peasemarsh",
    file: "Peasemarsh - making of.mp4",
    productId: "peasemarsh",
    description:
      "The scrub and bare poplars at Peasemarsh in late autumn, the broken sky brushed in first, then the gold and olive thicket, with the one red bush in the middle of it left until the end.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 4 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v5), so the CDN can't serve an old file.
    // 20 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    version: 9, // published 25 Dec 2026
  },
  {
    id: "blue-mountain-trail",
    title: "Blue Mountain Trail",
    file: "Blue Mountain Trail - making of.mp4",
    productId: "blue-mountain-trail-painting",
    description:
      "The trail up Blue Mountain in October, the pale yellow canopy and the coral maple on the left laid in first as soft masses, then the grey-brown trunks drawn down through them and the green undergrowth and leaf detail worked in around their feet.",
    seconds: 56,
    // 29 Nov 2026: repainted at 3308 x 1654 and Inglis Falls density, with the
    // fine-floor and region-trim fixes.
    // 2 Dec 2026: the impasto cut - the same painting, every stroke lit with its
    // relief as it goes down, ending on the print itself.
    // 5: the previous cut is at -v4, and a reused path would be served from the
    // CDN's cache.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    version: 7, // published 25 Dec 2026
  },
  {
    id: "alpine-ski-fall",
    title: "Alpine Ski Club: Fall",
    file: "Alpine Ski Club in the Fall - making of.mp4",
    productId: "alpine-ski-fall",
    description:
      "The lane into the Alpine Ski Club in autumn, the sky laid in long flat strokes, the greens massed underneath it, and the orange and red maples worked over them at the end.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 4 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v5), so the CDN can't serve an old file.
    // 19 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted without the stray strokes of tree colour in the open sky, and filmed in
    // impasto from the new painting, opening on the same chalk drawing.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 25 Dec 2026
  },
  {
    id: "council-beach",
    title: "Council Beach",
    file: "Council Beach - making of.mp4",
    productId: "council-beach",
    description:
      "Winter light at Council Beach in raised paint: the sky, the escarpment and the treeline laid in first in broad strokes, then the broken ice and the open water worked up stroke by stroke under a low sun.",
    seconds: 56,
    // 1 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new
    // painting, with the soundtrack of its earlier panorama cut restored.
    // 6: unused by any earlier cut, so the CDN can't serve an old file from cache.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: repainted (clean horizon and ridge, the sky's own blue) and filmed in impasto from the new
    // painting, with a chalk drawing first.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 28 Dec 2026: the finished painting touched up (a stray dark dash in the sky painted over) and filmed again.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    version: 9, // published 28 Dec 2026
  },
  {
    // 27 Dec 2026: new on the site. Filmed in impasto from the painting added on 22 Dec, chalk drawing first.
    id: "council-beach-sunrise",
    title: "Council Beach Sunrise",
    file: "Council Beach Sunrise - making of.mp4",
    productId: "council-beach-sunrise",
    description:
      "Sunrise over the snow at Council Beach: the pink and yellow sky laid in first, then the white shore, with the long blue shadows and the escarpment worked up last.",
    seconds: 56,
  },
  {
    id: "bridal-veil-falls",
    title: "Bridal Veil Falls",
    file: "Bridal Veil Falls - making of.mp4",
    productId: "bridal-veil-falls-painting",
    description:
      "The wide curtain of Bridal Veil Falls at Kagawong in raised paint: the dark limestone ledges and the trees massed in first, then the water drawn down over them in long strokes, every stroke catching the light as it goes down.",
    seconds: 56,
    // Nov 2026: repainted with the D settings and re-filmed by hand; published at -v3.
    // 1 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v3), so the CDN can't serve an old file.
    // 21 Dec 2026: repainted with the Dec 18 colour fixes (sky, lake and white water keep the
    // photo's own colour instead of a pastel or lilac tint) on the flat brush, and filmed in
    // impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again with a quicker opening and a chalk drawing of
    // the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "inglis-falls",
    title: "Inglis Falls, Owen Sound",
    file: "Inglis Falls - making of.mp4",
    productId: "inglis-falls",
    description:
      "The Sydenham River dropping off the escarpment south of Owen Sound, worked one area at a time: the centre of the falls first, then the rock ledges and the foreground stones, ending on the raised texture of the print.",
    seconds: 56,
    // Nov 2026: the Inglis Falls D painting (the one printed with texture), re-filmed; published at -v3.
    // 3 Dec 2026: repainted to the full standard (the Nov 28 fine-floor and
    // region-trim fixes, painted area by area) and filmed in impasto.
    // 6: unused by any earlier cut (the last was -v3), so the CDN can't serve an old file.
    // 21 Dec 2026: repainted with the Dec 18 colour fixes (white water, cloud and grey rock keep
    // the photo's own colour instead of a lilac or teal tint) on the flat brush, and filmed in
    // impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again with a quicker opening and a chalk drawing of
    // the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    version: 9, // published 25 Dec 2026
  },
  {
    id: "top-of-blue-mountain",
    title: "Top of Blue Mountain",
    file: "Top of Blue Mountain - making of.mp4",
    productId: "top-of-blue-mountain",
    description:
      "Autumn maples at the top of Blue Mountain, the pale sky and the gold of the lower canopy laid in first as broad masses, then the orange crowns built over them and the dark trunks and branches drawn up through the leaves, the sky opened in the gaps last.",
    seconds: 56,
    // 29 Nov 2026: repainted at 3308 x 1654 and Inglis Falls density, with the
    // fine-floor and region-trim fixes.
    // 2 Dec 2026: the impasto cut - the same painting, every stroke lit with its
    // relief as it goes down, ending on the print itself.
    // 5: the previous cut is at -v4, and a reused path would be served from the
    // CDN's cache.
    // 22 Dec 2026: repainted with the Dec 18 colour fixes, the sky opened between the leaves in the
    // photo's own colour, and a soft sun in place of the starburst; filmed in impasto from it.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again with a quicker opening and a chalk drawing of
    // the composition before the painting starts.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    version: 8, // published 25 Dec 2026
  },
  {
    id: "ravenna-canola",
    title: "Ravenna Canola",
    file: "Ravenna Canola - making of.mp4",
    productId: "ravenna-canola-painting",
    description:
      "A canola field in full bloom near Ravenna, the sky and the far ridge laid in long sweeps, the dark green crop massed underneath, and the yellow broken over it stroke by stroke to the end.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 4 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v5), so the CDN can't serve an old file.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 26 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    version: 8, // published 26 Dec 2026
  },
  {
    id: "the-grotto",
    title: "The Grotto",
    file: "The Grotto - making of.mp4",
    productId: "the-grotto-painting",
    description:
      "The limestone cliffs and turquoise water of the Grotto near Tobermory, opened in the open lake at the centre and spread out to the pale rock on both sides, the dark cliff faces and their green ledges built up over the lit stone, and the clear shallows at the foot of the cove left until last.",
    seconds: 56,
    // 29 Nov 2026: repainted at 3308 x 1654 (twice the pixels of the first cut)
    // and Inglis Falls density, with the fine-floor and region-trim fixes.
    // 2 Dec 2026: the impasto cut - the same painting, every stroke lit with its
    // relief as it goes down, ending on the print itself.
    // 5: the previous cut is at -v4, and a reused path would be served from the
    // CDN's cache.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted so no stroke crosses the horizon and without the stray yellow strokes in
    // the sky, and filmed in impasto from the new painting, opening on the same chalk drawing.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: repainted with smaller dabs of water colour above the horizon, and filmed in impasto
    // from the new painting. The film no longer shows bare canvas at its edges.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound raised, and the music slowed about 4% so it no
    // longer stops 2.5 s before the picture (picture untouched).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 28 Dec 2026: the finished painting touched up (the last dabs of water colour above the horizon and a
    // tan dash by the cliff painted over) and filmed again.
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 28 Dec 2026
  },
  {
    id: "blue-mountain-sunrise",
    title: "Blue Mountain Sunrise",
    file: "Blue Mountain Sunrise - making of.mp4",
    productId: "blue-mountain-sunrise-painting",
    description:
      "Sunrise over Blue Mountain in raised paint: the deep blue, magenta and red bands of sky blocked in from the centre outward with the yellow glow on the horizon, then the streaked cloud worked across them and the dark ridgeline and treetops cut in at the end.",
    seconds: 56,
    // 1 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: the previous cut is at -v5, and a reused path would be served from the
    // CDN's cache.
    // 24 Dec 2026: repainted with the Dec 18 colour fixes and the photo's own strength of colour (the
    // sky had come out stronger than the photograph), and filmed in impasto from the new painting, now
    // opening on a chalk drawing of the composition.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 26 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    version: 8, // published 26 Dec 2026
  },
  {
    id: "near-killarney",
    title: "Near Killarney",
    file: "Near Killarney - making of.mp4",
    productId: "near-killarney",
    description:
      "A quiet inlet near Killarney, the white quartzite shore massed in first, the pines set along it, and the green water and its reflections drawn across the foreground last.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: earlier cuts sit at -v2 to -v4, and a reused path would be served from
    // the CDN's cache.
    // 4 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: unused by any earlier cut (the last was -v5), so the CDN can't serve an old file.
    // 19 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: repainted (pale areas keep the photo's own brightness instead of washing out)
    // and filmed in impasto from the new painting, opening on a chalk drawing of the composition.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "scenic-caves",
    title: "Scenic Caves",
    file: "Scenic Caves - making of.mp4",
    productId: "scenic-caves",
    description:
      "Low winter sun across the groomed trails at Scenic Caves: the bare hardwoods massed in first and the long blue shadows laid across the snow straight after.",
    seconds: 56,    // 3 Dec 2026: the film had no soundtrack; now has its own music, made for it.
    // 5 Dec 2026: replace flag off - the -v7 music cut is published, and the repaint (running
    // now) goes up at -v8 once it has been looked at.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: cut again with a chalk drawing sketched on the ground coat first, like the other films,
    // and no bare canvas at the edges.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    version: 8, // published 27 Dec 2026
  },
  {
    id: "singhampton",
    title: "Singhampton",
    file: "Singhampton - making of.mp4",
    productId: "singhampton",
    description:
      "Spruce bent under deep fresh snow near Singhampton, shown in raised paint under a lamp: the snow laid in first as broad pale masses across the treeline and the field, then the dark trunks and boughs worked into it, every stroke standing up from the canvas, until each tree stands out of the white.",
    seconds: 56,
    // 30 Nov 2026: the impasto cut - the same painting and pacing, every stroke
    // lit with its relief as it goes down (the brush model behind the printed
    // height map), ending on the print itself.
    // 5: the previous cut is at -v4, and a reused path would be served from
    // the CDN's cache.
    // 19 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 6: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 24 Dec 2026: repainted without the stray strokes of tree colour in the open sky and on the snow,
    // and filmed in impasto from the new painting, opening on the same chalk drawing.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "delphi-point",
    title: "Delphi Point",
    file: "Delphi Point - making of.mp4",
    productId: "delphi-point-painting",
    description:
      "Limestone shelves running out into the waves at Delphi Point, the broken autumn sky worked up from the darks.",
    seconds: 56,    // 3 Dec 2026: the film had no soundtrack; now has its own music, made for it.
    // 5 Dec 2026: repainted to the full standard (Inglis density, the Nov 28 fixes,
    // edge-trimmed) and filmed in impasto from the new painting, with its own music.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: cut again with a chalk drawing sketched on the ground coat first, like the other films,
    // and no bare canvas at the edges.
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    version: 10, // published 27 Dec 2026
  },
  {
    id: "lora-bay",
    title: "Lora Bay",
    file: "Lora Bay - making of.mp4",
    productId: "lora-bay",
    description:
      "The shore at Lora Bay in winter in raised paint: the sky, the snowbank and the open water laid in first in broad strokes, then the bare tree, the dark line of the far shore and the ripples across the foreground worked up stroke by stroke.",
    seconds: 56,
    // 1 Dec 2026: repainted to the full standard (Inglis density, the Nov 28
    // fine-floor and region-trim fixes) and filmed in impasto from the new painting.
    // 6: the previous cut is at -v5, and a reused path would be served from the
    // CDN's cache.
    // 20 Dec 2026: repainted with the Dec 18 colour fixes (neutral snow, water and sky keep
    // the photo's own colour instead of a lilac or teal tint; tight curls straightened) and
    // filmed in impasto from the new painting.
    // 7: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026: the same painting, filmed again: thinner paint in the plain areas, as it is now
    // printed, a quicker opening, and a chalk drawing of the composition before the painting starts.
    // 8: unused by any earlier cut, so the CDN can't serve an old file.
    // 23 Dec 2026 (evening): repainted so no stroke crosses the horizon, which now reads as one clean
    // line, and filmed in impasto from the new painting, opening on the same chalk drawing.
    // 9: unused by any earlier cut, so the CDN can't serve an old file.
    // 25 Dec 2026: the same film cut again so its first seconds show no bare canvas at the edges
    // (every frame is trimmed the way the painting is).
    // 10: unused by any earlier cut, so the CDN can't serve an old file.
    // 27 Dec 2026: the same film with its sound levelled to match the other films (picture untouched).
    // 11: unused by any earlier cut, so the CDN can't serve an old file.
    version: 11, // published 27 Dec 2026
  },
];

async function nextSortOrder() {
  const max = await prisma.makingOf.aggregate({ _max: { sortOrder: true } });
  return (max._max.sortOrder ?? 0) + 1;
}

async function main() {
  if (!DRY && !process.env.BLOB_READ_WRITE_TOKEN) {
    console.error("BLOB_READ_WRITE_TOKEN is not set — check .env.local. Nothing uploaded.");
    process.exit(1);
  }
  console.log(DRY ? "DRY RUN — nothing uploaded, nothing written\n" : "Publishing films\n");
  let created = 0, skipped = 0;

  for (const f of FILMS) {
    const existing = await prisma.makingOf.findUnique({ where: { id: f.id } });
    if (existing && !f.replace) {
      console.log(`   skip     ${f.id} (already published)`);
      skipped++;
      continue;
    }
    if (!existing && f.replace) {
      console.log(`!! ${f.id}: marked replace but no existing row — publishing as new`);
    }

    const videoPath = path.join(VIDEO_DIR, f.file);
    const posterPath = path.join(VIDEO_DIR, "posters", `${f.id}-poster.jpg`);
    for (const p of [videoPath, posterPath]) {
      if (!fs.existsSync(p)) {
        console.log(`!! ${f.id}: missing ${p}`);
        return;
      }
    }
    const vBytes = fs.statSync(videoPath).size;
    const pBytes = fs.statSync(posterPath).size;
    console.log(`   ${f.replace && existing ? "replace " : "publish "} ${f.id}  video ${(vBytes / 1048576).toFixed(1)}MB  poster ${(pBytes / 1024).toFixed(0)}KB`);
    if (DRY) { created++; continue; }

    // A replacement gets a new path: the same URL would be served from CDN cache
    // long after the file underneath changed.
    const key = f.replace && existing ? `${f.id}-v${f.version ?? 2}` : f.id;

    // Films live under faststart/ and are expected to have moov at the front.
    // Publishing one that doesn't is the bug this prefix exists to mark as fixed.
    const ready = faststartCopy(videoPath, f.id);
    if (ready.remuxed) console.log(`            remuxed for faststart before upload`);

    const video = await put(`making-of/faststart/${key}.mp4`, fs.readFileSync(ready.path), {
      token: blobToken(),
      access: "public", contentType: "video/mp4", addRandomSuffix: false, allowOverwrite: true,
    });

    // The player reserves its box from this table, so a film missing from it
    // renders at 4:3 and shifts on load. Loud, not fatal — a wrong-shaped
    // placeholder is not worth failing a publish over.
    if (!posterSizes[f.id]) {
      console.log(`!! ${f.id}: no entry in data/making-of-poster-sizes.ts — add one (ffprobe the poster) or it renders 4:3`);
    }
    const poster = await put(`making-of/${key}-poster.jpg`, fs.readFileSync(posterPath), {
      token: blobToken(),
      access: "public", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true,
    });
    // Always written, null included: a replaced film must not keep the old
    // film's cut, which opens on the old painting.
    let reelUrl: string | null = null;
    try {
      reelUrl = await publishReelCut({ filmPath: ready.path, posterPath, videoUrl: video.url });
      console.log(`            reel cut -> ${reelUrl}`);
    } catch (e) {
      console.log(`!! ${f.id}: reel cut failed (${e instanceof Error ? e.message : String(e)}) — run npm run instagram:reel-cuts -- --commit --id ${f.id}`);
    }
    if (existing) {
      await prisma.makingOf.update({
        where: { id: f.id },
        data: { videoUrl: video.url, posterUrl: poster.url, reelUrl, description: f.description, seconds: f.seconds },
      });
      console.log(`            replaced -> ${video.url}`);
    } else {
      await prisma.makingOf.create({
        data: {
          id: f.id, title: f.title, videoUrl: video.url, posterUrl: poster.url, reelUrl,
          description: f.description, productId: f.productId, seconds: f.seconds,
          visible: true, sortOrder: await nextSortOrder(),
        },
      });
      console.log(`            -> ${video.url}`);
    }
    created++;
  }
  console.log(`\npublished ${created}, skipped ${skipped}`);
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
