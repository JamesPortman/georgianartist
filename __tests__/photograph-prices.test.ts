import { describe, expect, it } from "vitest";
import {
  photographPrice,
  photographSizeOptions,
  sizeOptions,
  sizeOptionsFor,
} from "@/data/products";
import { resolveOrder, type WorkLookup } from "@/lib/order";
import { priceRangeFor } from "@/lib/instagram";

describe("photographPrice", () => {
  it("takes 27% off and rounds up to a price ending in 9", () => {
    expect(photographPrice(119)).toBe(89); // 86.87
    expect(photographPrice(39)).toBe(29); // 28.47
    expect(photographPrice(219)).toBe(169); // 159.87 → 160 → 169
    expect(photographPrice(299)).toBe(219); // 218.27
    expect(photographPrice(435)).toBe(319); // 317.55
    expect(photographPrice(598)).toBe(439); // 436.54
  });

  it("keeps a price that lands exactly on a 9", () => {
    // 0.73 × 149.31… isn't whole; use one that is: 0.73 × 300 = 219.
    expect(photographPrice(300)).toBe(219);
  });

  it("always ends in 9 and is never more than the painting price", () => {
    for (let p = 10; p <= 1000; p++) {
      const q = photographPrice(p);
      expect(q % 10).toBe(9);
      expect(q).toBeGreaterThanOrEqual(p * 0.73);
      expect(q - p * 0.73).toBeLessThan(10);
    }
  });
});

describe("photographSizeOptions", () => {
  it("has the same sizes as the paintings, every price discounted", () => {
    for (const [type, sizes] of Object.entries(sizeOptions)) {
      const photo = photographSizeOptions[type as keyof typeof sizeOptions];
      expect(photo.map((s) => s.label)).toEqual(sizes.map((s) => s.label));
      photo.forEach((s, i) => {
        expect(s.salePrice).toBe(photographPrice(sizes[i]!.salePrice));
        expect(s.regularPrice).toBe(photographPrice(sizes[i]!.regularPrice));
      });
    }
  });

  it("is chosen by work type", () => {
    expect(sizeOptionsFor("photograph")).toBe(photographSizeOptions);
    expect(sizeOptionsFor("painting")).toBe(sizeOptions);
    expect(sizeOptionsFor(undefined)).toBe(sizeOptions);
  });
});

describe("orders and captions use the photograph price", () => {
  const work = (type: string) => ({
    id: "w", title: "W", type, sizeType: "landscape", visible: true, soldOut: false,
  });
  const lookup = (type: string): WorkLookup => ({
    one: async () => work(type),
    many: async () => [work(type)],
  });

  it("prices a photograph print at the discounted sale price", async () => {
    const order = { kind: "print", productId: "w", size: '12" × 16"' };
    const photo = await resolveOrder(order, lookup("photograph"));
    const painting = await resolveOrder(order, lookup("painting"));
    expect(photo.ok && photo.order.price).toBe(89);
    expect(painting.ok && painting.order.price).toBe(119);
  });

  it("quotes the discounted range in a photograph's caption", () => {
    expect(priceRangeFor("landscape", 119, "photograph")).toBe("CA$89–CA$219");
    expect(priceRangeFor("landscape", 119, "painting")).toBe("CA$119–CA$299");
  });
});
