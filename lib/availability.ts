/**
 * Which works belong in a gallery grid, given the active filter, and in what
 * order.
 *
 *   Sold-out filter      only sold-out work
 *   New / On sale        only work you can buy — a sold-out piece is neither
 *   All, or a category   everything, with sold-out work after all of it
 *
 * Sold-out work used to be kept out of every view except its own filter. That
 * kept the shop grid purely buyable, but it also hid the site's best evidence:
 * collectors' photos of paintings in their homes exist only on sold-out work,
 * so the most persuasive thing on the site sat behind a dropdown. It now
 * follows the work for sale, never interleaved with it — whatever sort is
 * chosen, `soldOutLast` puts it at the end. The photographs gallery marks it
 * and offers the Sold-out filter; the paintings gallery does neither (the
 * owner's decision, Dec 2026) and treats an old ?category=__soldout__ as All.
 *
 * It lives here rather than inline in the two gallery clients because those
 * clients filter differently — the paintings grid has New and Sale pseudo-
 * categories the photographs grid doesn't — and a rule copied into both is a
 * rule that will be changed in one.
 */

/**
 * Sentinel category for "show the archive". Shares the `__x__` shape with the
 * existing `__new__` and `__sale__` pseudo-categories, so it slides into the
 * same <select> and the same URL parameter.
 */
export const SOLD_OUT_FILTER = "__soldout__";

/** Views that exist to sell something, so sold-out work has no place in them. */
const BUYABLE_ONLY = new Set(["__new__", "__sale__"]);

/** Whether this view leaves sold-out work out entirely. */
export function excludesSoldOut(activeCategory: string | null): boolean {
  return activeCategory !== null && BUYABLE_ONLY.has(activeCategory);
}

export function matchesAvailability(
  item: { soldOut?: boolean },
  activeCategory: string | null
): boolean {
  if (activeCategory === SOLD_OUT_FILTER) return !!item.soldOut;
  if (excludesSoldOut(activeCategory)) return !item.soldOut;
  return true;
}

/**
 * Everything for sale first, sold-out work after it, each keeping the order it
 * arrived in.
 *
 * Applied after the chosen sort rather than folded into it, so "Price: Low to
 * High" still sorts both groups by price — it just never lets a sold-out piece
 * sit between two things someone can actually order.
 */
export function soldOutLast<T extends { soldOut?: boolean }>(items: T[]): T[] {
  return [...items.filter((p) => !p.soldOut), ...items.filter((p) => p.soldOut)];
}

/**
 * New work first, then work on sale, then everything else, each group keeping
 * the order it arrived in (the catalogue's sortOrder): the "Featured" order of
 * both galleries (the owner's request, Dec 2026). A work that is both new and
 * on sale counts as new. Applied before `soldOutLast`, which still has the
 * last word: a sold-out work flagged New does not jump the queue.
 */
export function promotedFirst<T extends { isNew?: boolean; onSale?: boolean }>(items: T[]): T[] {
  const rank = (p: T) => (p.isNew ? 0 : p.onSale ? 1 : 2);
  return [0, 1, 2].flatMap((r) => items.filter((p) => rank(p) === r));
}

/**
 * schema.org availability for a work's JSON-LD.
 *
 * Structured data is read by machines that will not notice the "Sold out"
 * badge next to it. Leaving this at InStock is how a sold-out piece keeps
 * showing a price in a Google result long after the page stopped offering one.
 */
export function availabilitySchema(soldOut?: boolean): string {
  return soldOut ? "https://schema.org/SoldOut" : "https://schema.org/InStock";
}
