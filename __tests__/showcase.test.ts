import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { randomShowcases } = await import("../lib/showcase");
const { giftShopProducts } = await import("../data/giftShop");

const works = ["lora-bay", "council-beach", "local-farm-painting", "top-of-blue-mountain", "the-grotto"].map(
  (id) => ({ id, title: id, image: `/paintings/${id}.jpg` })
);
const ids = (list: ({ id: string } | null)[]) => list.map((w) => w?.id ?? null);
/** A fixed sequence standing in for Math.random. */
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length]!;
};

describe("randomShowcases", () => {
  it("gives every gift-shop card a different work", () => {
    for (let run = 0; run < 200; run++) {
      const picked = ids(randomShowcases(works, giftShopProducts.length));
      expect(new Set(picked).size).toBe(giftShopProducts.length);
      for (const id of picked) expect(works.map((w) => w.id)).toContain(id);
    }
  });

  it("follows the random numbers it is given", () => {
    expect(ids(randomShowcases(works, 3, seq(0, 0, 0)))).toEqual(["lora-bay", "council-beach", "local-farm-painting"]);
    // 0.99 picks the last of what's left each time; each pick swaps the
    // displaced work into that last place.
    expect(ids(randomShowcases(works, 3, seq(0.99)))).toEqual(["the-grotto", "lora-bay", "council-beach"]);
    expect(ids(randomShowcases(works, 2, seq(0.5, 0)))).toEqual(["local-farm-painting", "council-beach"]);
  });

  it("changes between visits", () => {
    const seen = new Set<string>();
    for (let run = 0; run < 50; run++) seen.add(ids(randomShowcases(works, 3)).join(","));
    expect(seen.size).toBeGreaterThan(1);
  });

  it("can show every work, not only the first few", () => {
    const seen = new Set<string>();
    for (let run = 0; run < 200; run++) for (const id of ids(randomShowcases(works, 3))) seen.add(id!);
    expect(seen.size).toBe(works.length);
  });

  it("repeats only when there are fewer works than cards, and never crashes on none", () => {
    expect(ids(randomShowcases(works.slice(0, 2), 3, seq(0)))).toEqual(["lora-bay", "council-beach", "lora-bay"]);
    expect(randomShowcases([], 3)).toEqual([null, null, null]);
  });

  it("does not change the list it was given", () => {
    const copy = works.map((w) => w.id);
    randomShowcases(works, 3, seq(0.99));
    expect(works.map((w) => w.id)).toEqual(copy);
  });
});
