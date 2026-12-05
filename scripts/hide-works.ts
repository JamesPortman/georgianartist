/**
 * Hide (or show again) a painting and its making-of film together (Dec 5, 2026).
 *
 * Product.visible = false takes a work off the site entirely (galleries, its
 * page, the sitemap, Buy Now); MakingOf.visible = false takes its film off
 * /making-of. The admin toggles them one at a time in two places; this does
 * both for every work named, so a painting being reworked never shows with
 * its old film, or the reverse.
 *
 * First use: Delphi Point and Scenic Caves, hidden while they are repainted.
 *
 * Run with:
 *   cd /Users/jportman/NewSite && DATABASE_ALLOW_HOST=<production host> /opt/homebrew/bin/npx tsx scripts/hide-works.ts [--show] [--dry-run] <productId:filmId> ...
 *
 * e.g.  ... scripts/hide-works.ts delphi-point-painting:delphi-point scenic-caves:scenic-caves
 *       ... scripts/hide-works.ts --show delphi-point-painting:delphi-point
 *
 * The photograph of the same view is a separate product and is not touched.
 * Single-row updates only (the Neon HTTP adapter has no transactions).
 * Then press Refresh site in the admin, or wait up to an hour.
 */

import dotenv from "dotenv";
dotenv.config();
dotenv.config({ path: ".env.local", override: true });
import { PrismaClient } from "@prisma/client";
import { PrismaNeonHttp } from "@prisma/adapter-neon";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertDatabaseAllowed } from "../lib/db-guard";

const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const SHOW = args.includes("--show");
const PAIRS = args.filter((a) => !a.startsWith("--")).map((a) => {
  const [productId, filmId] = a.split(":");
  return { productId: productId ?? "", filmId: filmId || null };
});

const url = process.env.DATABASE_URL!;
assertDatabaseAllowed(); // off Vercel, only a local or named database (lib/db-guard.ts)
const prisma = new PrismaClient({
  adapter: /neon\.tech/i.test(url) ? new PrismaNeonHttp(url, {}) : new PrismaPg({ connectionString: url }),
});

async function main() {
  if (!PAIRS.length || PAIRS.some((p) => !p.productId)) {
    console.error("Name at least one work as <productId:filmId> (filmId optional).");
    process.exitCode = 1;
    return;
  }
  const visible = SHOW;
  console.log(`${DRY ? "DRY RUN: nothing written. " : ""}${SHOW ? "Showing" : "Hiding"}:\n`);

  for (const { productId, filmId } of PAIRS) {
    const p = await prisma.product.findUnique({ where: { id: productId } });
    if (!p) {
      console.log(`!! no product ${productId}`);
      process.exitCode = 1;
    } else if (p.type !== "painting") {
      console.log(`!! ${productId} is a ${p.type}, not a painting - left alone`);
      process.exitCode = 1;
    } else {
      console.log(`   painting ${productId}: visible ${p.visible} -> ${visible}`);
      if (!DRY && p.visible !== visible) await prisma.product.update({ where: { id: productId }, data: { visible } });
    }
    if (filmId) {
      const f = await prisma.makingOf.findUnique({ where: { id: filmId } });
      if (!f) {
        console.log(`!! no film ${filmId}`);
        process.exitCode = 1;
      } else {
        console.log(`   film     ${filmId}: visible ${f.visible} -> ${visible}`);
        if (!DRY && f.visible !== visible) await prisma.makingOf.update({ where: { id: filmId }, data: { visible } });
      }
    }
  }
  console.log("\nDone. Press Refresh site in the admin to show it at once.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
