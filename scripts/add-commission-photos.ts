/**
 * One-off (Nov 29, 2026): give the commission examples the photograph each
 * was painted from (CommissionExample.photo), shown folded under the caption
 * on /commissions.
 *
 * Each photo is re-encoded with prepareHomePhoto(), as a collector's photo is:
 * EXIF (GPS above all) stripped, orientation applied, and NO copyright notice,
 * since the photograph may be the client's. It goes to the private store under
 * commissions/ and is served through /media only while the example is visible.
 *
 * Also corrects Mimi's subject to "Bengal cat" if her row was written with
 * anything else.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/add-commission-photos.ts [--dry-run]
 *
 * Safe to re-run: an example that already has a photo is left alone, and one
 * not yet on /commissions is skipped (run its add-commission-<name>.ts first).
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
import { prepareHomePhoto } from "../lib/home-photo";
import { mediaPath, privateBlobToken } from "../lib/private-blob";
import { blobToken } from "./blob-token";

const DRY = process.argv.includes("--dry-run");
const STUDIO = "/Users/jportman/Documents/To make paintings";

const PHOTOS = [
  { name: "Duncan", file: `${STUDIO}/Duncan Puppy New.jpg`, blob: "commissions/duncan-photo.jpg" },
  // The photo as taken, with its background (rebelle/mimi_source.jpg), not
  // Mimi.png, whose background was removed for painting.
  { name: "Mimi", file: `${STUDIO}/rebelle/mimi_source.jpg`, blob: "commissions/mimi-photo.jpg", subject: "Bengal cat" },
] as const;

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

async function main() {
  console.log(DRY ? "DRY RUN: nothing uploaded, nothing written\n" : "Adding source photos to /commissions\n");

  for (const p of PHOTOS) {
    const row = await prisma.commissionExample.findFirst({ where: { name: p.name } });
    if (!row) {
      console.log(`   skip     ${p.name}: not on /commissions yet`);
      continue;
    }
    if ("subject" in p && row.subject !== p.subject) {
      console.log(`   subject  ${p.name}: "${row.subject}" -> "${p.subject}"`);
      if (!DRY) await prisma.commissionExample.update({ where: { id: row.id }, data: { subject: p.subject } });
    }
    if (row.photo) {
      console.log(`   skip     ${p.name}: already has its photo`);
      continue;
    }
    if (!fs.existsSync(p.file)) {
      console.log(`!! missing ${p.file}`);
      process.exitCode = 1;
      continue;
    }
    const photo = await prepareHomePhoto(fs.readFileSync(p.file));
    console.log(`   photo    ${p.name}  ${(photo.length / 1e6).toFixed(1)} MB  (metadata stripped, no copyright notice)`);
    if (DRY) continue;

    const privateToken = privateBlobToken();
    const stored = privateToken
      ? mediaPath(
          (await put(p.blob, photo, { access: "private", token: privateToken, contentType: "image/jpeg", addRandomSuffix: true }))
            .pathname
        )
      : (await put(p.blob, photo, { access: "public", token: blobToken(), contentType: "image/jpeg", addRandomSuffix: true })).url;
    await prisma.commissionExample.update({ where: { id: row.id }, data: { photo: stored } });
    console.log(`   update   ${p.name}: photo ${stored}`);
  }
  console.log("\nDone. /commissions shows it within the hour, or at once after Refresh site in the admin.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
