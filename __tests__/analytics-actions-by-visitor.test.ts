import { describe, expect, it } from "vitest";
import { groupActionsByVisitor, intentOf, type ActionEventRow } from "@/lib/analytics";

const at = (iso: string) => new Date(`2026-12-0${iso}Z`);
const ev = (visitorId: string, when: string, action: string | null, productId: string | null = null): ActionEventRow => ({
  visitorId,
  createdAt: at(when),
  action,
  productId,
  path: "/",
  city: null,
  country: null,
  device: "desktop",
});

describe("groupActionsByVisitor", () => {
  it("returns nothing for no events", () => {
    expect(groupActionsByVisitor([])).toEqual([]);
  });

  it("puts one visitor's events in time order, whatever order they arrive in", () => {
    const [g] = groupActionsByVisitor([
      ev("a", "4T18:34:00", "buy_open", "northwinds-beach"),
      ev("a", "4T18:29:00", "product_click", "northwinds-beach"),
      ev("a", "4T18:31:00", "product_click", "the-grotto-painting"),
    ]);
    expect(g!.events.map((e) => e.createdAt.toISOString().slice(11, 16))).toEqual(["18:29", "18:31", "18:34"]);
    expect(g!.last.toISOString().slice(11, 16)).toBe("18:34");
    expect(g!.strongest).toBe("buy_open");
    expect(g!.intent).toBe(4);
  });

  it("ranks by intent before number of actions", () => {
    const groups = groupActionsByVisitor([
      ev("browser", "1T10:00:00", "product_click"),
      ev("browser", "1T10:01:00", "product_click"),
      ev("browser", "1T10:02:00", "product_click"),
      ev("buyer", "2T10:00:00", "buy_open"),
      ev("sender", "3T10:00:00", "buy_submit"),
    ]);
    expect(groups.map((g) => g.visitorId)).toEqual(["sender", "buyer", "browser"]);
  });

  it("breaks an intent tie on the number of actions, then on recency", () => {
    const groups = groupActionsByVisitor([
      ev("old", "1T10:00:00", "product_click"),
      ev("new", "3T10:00:00", "product_click"),
      ev("busy", "2T10:00:00", "product_click"),
      ev("busy", "2T10:05:00", "product_click"),
    ]);
    expect(groups.map((g) => g.visitorId)).toEqual(["busy", "new", "old"]);
  });

  it("keeps the earliest of equally strong actions as the strongest", () => {
    const [g] = groupActionsByVisitor([
      ev("a", "1T10:05:00", "outbound_click"),
      ev("a", "1T10:00:00", "product_click"),
    ]);
    expect(g!.strongest).toBe("product_click");
  });

  it("ranks spam below everything, and unknown actions as browsing", () => {
    expect(intentOf("spam_blocked")).toBeLessThan(intentOf("product_click"));
    expect(intentOf("something_new")).toBe(intentOf("product_click"));
    expect(intentOf(null)).toBe(intentOf("product_click"));
    const groups = groupActionsByVisitor([ev("bot", "3T10:00:00", "spam_blocked"), ev("person", "1T10:00:00", "something_new")]);
    expect(groups.map((g) => g.visitorId)).toEqual(["person", "bot"]);
    expect(groups[1]!.strongest).toBe("spam_blocked");
  });
});
