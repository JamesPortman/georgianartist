import { catalogue } from "@/lib/catalogue-cache";
import { blurDataURLs } from "@/data/blurs";

export type Showcase = {
  id: string;
  title: string;
  image: string;
  blurDataURL?: string;
};

/**
 * Deterministic index for `key` over a list of `length`.
 *
 * Deliberately not random: a thumbnail that reshuffled on every request would
 * make the page flicker between renders and defeat image caching. Same key +
 * same catalogue = same pick, and it only changes when the catalogue does.
 */
function pick(key: string, length: number): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % length;
}

/**
 * Currently-visible works, ordered stably, for anywhere the site needs to show
 * "some artwork" rather than one specific piece.
 *
 * Everything that shows a work should route through here rather than naming an
 * image by path. Hardcoded paths cannot know that a work has been hidden, and
 * two of the gift shop's three thumbnails had gone stale exactly that way.
 *
 * `forSale` leaves out sold-out work too — for the gift shop, which sells
 * cards and calendars of the work that is still available, not of editions
 * that have closed. Off by default: the site's share image may still be any
 * visible work.
 */
export async function getVisibleWorks(
  type?: "painting" | "photograph",
  { forSale = false }: { forSale?: boolean } = {}
): Promise<Showcase[]> {
  const rows = await catalogue.product.findMany({
    where: { visible: true, ...(type ? { type } : {}), ...(forSale ? { soldOut: false } : {}) },
    orderBy: [{ type: "asc" }, { sortOrder: "asc" }],
    select: { id: true, title: true, image: true, blurDataURL: true },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    image: r.image,
    blurDataURL: r.blurDataURL ?? blurDataURLs[r.id],
  }));
}

/**
 * One visible work, chosen deterministically from `key`. Returns null only when
 * the catalogue has nothing visible at all, which callers must handle rather
 * than rendering a broken image.
 */
export function showcaseFor(works: Showcase[], key: string): Showcase | null {
  if (!works.length) return null;
  return works[pick(key, works.length)] ?? null;
}

/**
 * `count` different works, chosen at random: the gift shop's three cards show a
 * new set on every visit (the owner's request, Dec 2026). It used to be a fixed,
 * deterministic pick with a preferred painting for the calendar. The page renders
 * per request on the server, so there is no flicker between server and browser,
 * and each image is still cached on its own. Repeats only when there are fewer
 * works than cards; `random` is injectable for tests.
 */
export function randomShowcases(
  works: Showcase[],
  count: number,
  random: () => number = Math.random,
): (Showcase | null)[] {
  if (!works.length) return Array.from({ length: count }, () => null);
  const pool = [...works];
  // A partial Fisher-Yates shuffle: the first `count` places end up a uniform
  // random selection without repeats.
  for (let i = 0; i < Math.min(count, pool.length); i++) {
    const j = i + Math.floor(random() * (pool.length - i));
    const a = pool[i]!;
    pool[i] = pool[j]!;
    pool[j] = a;
  }
  return Array.from({ length: count }, (_, i) => pool[i % pool.length] ?? null);
}
