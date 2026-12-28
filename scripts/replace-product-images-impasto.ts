/**
 * One-off (Nov 30, 2026): every painting's product image becomes its impasto
 * rendering - the colour lit with the height map the print is made from
 * (rebelle/product_impasto.py), so the shop shows the raised paint a buyer
 * gets, as the impasto making-of films now end on.
 *
 * Each image is handled as the admin's "Replace image" does
 * (app/actions/admin.ts updateProductAction): the artist's copyright stamped,
 * uploaded under paintings/ with a fresh random suffix (a new URL, so no cache
 * serves the old one), a new blur placeholder, the generated room view cleared
 * so the CSS composite of the new image takes over, and the natural size set.
 * The old image is left for scripts/prune-orphan-blobs.ts.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/replace-product-images-impasto.ts [--dry-run] [--only <productId>]
 *
 * Safe to re-run: a product whose image is already an impasto rendering
 * ("-impasto" in its URL, or "-impasto-<tag>" for a painting in REPAINTED) is skipped. A file that is missing is reported and
 * skipped, so a painting still being repainted can be added on a later run.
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
import { mediaPath, privateBlobToken } from "../lib/private-blob";
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const onlyAt = process.argv.indexOf("--only");
const ONLY = onlyAt > 0 ? process.argv[onlyAt + 1] : null;
const DIR = "/Users/jportman/Documents/To make paintings/Impasto product images";

/**
 * Paintings repainted to the full standard (Inglis density, the Nov 28 fixes) after their first
 * impasto rendering went up: their new rendering carries this tag in its URL, so the first
 * rendering counts as out of date and is replaced once. Add a painting here as its repaint lands.
 */
const REPAINTED: Record<string, string> = {
  // 5 Dec 2026: every rendering remade from the edge-trimmed files (rebelle/edge_trim.py - the
  // bare-canvas strip Rebelle leaves at the canvas edge cut off colour and height map alike),
  // so the shop shows exactly what Arius prints. Scenic Caves follows when its repaint lands.
  // 19 Dec 2026 (r4): Bruce Trail at Epping, Singhampton, Alpine Ski Club in the Fall, Beaver
  // River Access and Near Killarney repainted with the Dec 18 colour fixes (neutral snow, water
  // and sky keep the photo's own colour; tight curls straightened), rendered from the new files.
  // 20 Dec 2026 (r4): Northwinds Beach, Lora Bay and Peasemarsh, the same fixes - the last three
  // of the eight January pictures.
  // 21 Dec 2026 (r4): Local Farm, Bruce Trail in the Grey Highlands and Inglis Falls, the same
  // fixes on the flat brush.
  // 21 Dec 2026 (r4): Manitoulin Island and Bridal Veil Falls, the same fixes on the flat brush.
  // 22 Dec 2026 (r4): Top of Blue Mountain, the same fixes, with the soft sun.
  // 23 Dec 2026: Near Killarney, Northwinds Beach, Manitoulin Island (r5), Ravenna Canola, The Grotto
  // and Blue Mountain Trail (r4) repainted so pale areas keep the photo's own brightness; Lora Bay,
  // Singhampton, Alpine Ski Club in the Fall, Peasemarsh, Bruce Trail at Epping and Beaver River
  // Access (r5) are the same paintings, lit with the thinner paint in plain areas they now print with.
  // 23 Dec 2026, evening (r6): Northwinds Beach and Lora Bay repainted so no stroke crosses the
  // horizon.
  // 24 Dec 2026: Manitoulin Island, Singhampton, Bruce Trail at Epping, Alpine Ski Club in the Fall
  // (r6) and The Grotto (r5) repainted without the stray strokes in open sky and snow; The Grotto's
  // horizon and Manitoulin's far ridge are clean lines.
  // 24 Dec 2026, evening: Local Farm (r5) repainted without the stray stroke in the sky; Blue Mountain
  // Sunrise and Sunset (r4) repainted with the Dec 18 colour fixes at the photo's own strength of colour.
  // 25 Dec 2026: Manitoulin Island (r7) repainted so the far hills keep the photograph's own blue; The
  // Grotto (r6) repainted with smaller dabs of water colour above its horizon.
  "the-grotto-painting": "r7",
  "top-of-blue-mountain": "r4",
  "local-farm-painting": "r5",
  "blue-mountain-trail-painting": "r4",
  "singhampton": "r6",
  "bruce-trail-epping": "r6",
  "inglis-falls": "r4",
  "bruce-trail": "r4",
  "bridal-veil-falls-painting": "r4",
  "beaver-river-access": "r5",
  "manitoulin-island": "r7",
  "northwinds-beach": "r6",
  "lora-bay": "r6",
  "delphi-point-painting": "r3",
  "ravenna-canola-painting": "r4",
  "alpine-ski-fall": "r6",
  "near-killarney": "r5",
  "peasemarsh": "r5",
  "blue-mountain-sunrise-painting": "r4",
  "blue-mountain-sunset-painting": "r4",
  // 27 Dec 2026: r4, repainted with a clean horizon and ridge and the sky's own blue.
  // 28 Dec 2026: r5, and The Grotto r7 above: stray marks in the sky painted over.
  "council-beach": "r5",
};

/** Product id -> <id>.jpg in DIR. */
const PRODUCTS = [
  "the-grotto-painting",
  "top-of-blue-mountain",
  "local-farm-painting",
  "scenic-caves",
  "blue-mountain-trail-painting",
  "singhampton",
  "bruce-trail-epping",
  "inglis-falls",
  "bruce-trail",
  "bridal-veil-falls-painting",
  "beaver-river-access",
  "manitoulin-island",
  "northwinds-beach",
  "lora-bay",
  "delphi-point-painting",
  "ravenna-canola-painting",
  "alpine-ski-fall",
  "near-killarney",
  "peasemarsh",
  "blue-mountain-sunrise-painting",
  "blue-mountain-sunset-painting",
  "council-beach",
];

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
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Replacing product images with impasto renderings\n");
  let done = 0;
  for (const id of PRODUCTS) {
    if (ONLY && id !== ONLY) continue;
    const file = path.join(DIR, `${id}.jpg`);
    const p = await prisma.product.findUnique({ where: { id } });
    if (!p) { console.log(`   skip     ${id}: no such product`); continue; }
    if (p.type !== "painting") { console.log(`   skip     ${id}: not a painting (${p.type})`); continue; }
    const marker = REPAINTED[id] ? `-impasto-${REPAINTED[id]}` : "-impasto";
    if (p.image.includes(marker)) { console.log(`   skip     ${id}: already the impasto rendering`); continue; }
    if (!fs.existsSync(file)) { console.log(`   skip     ${id}: no rendering yet (${file})`); continue; }

    const raw = fs.readFileSync(file);
    const meta = await sharp(raw).metadata();
    const image = embedCopyright(raw);
    const blur = await sharp(raw).resize(16).jpeg({ quality: 50 }).toBuffer();
    console.log(`   replace  ${id}  ${meta.width}x${meta.height}  ${(image.length / 1e6).toFixed(1)} MB  (was ${p.image})`);
    if (DRY) continue;
    const stored = await upload(`paintings/${id}${marker}.jpg`, image);
    await prisma.product.update({
      where: { id },
      data: {
        image: stored,
        blurDataURL: `data:image/jpeg;base64,${blur.toString("base64")}`,
        mockupImage: null,
        naturalWidth: meta.width ?? p.naturalWidth,
        naturalHeight: meta.height ?? p.naturalHeight,
      },
    });
    console.log(`            -> ${stored}`);
    done++;
  }
  console.log(`\nDone: ${done} replaced. Press Refresh site in the admin to show them at once.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
