import { describe, it, expect } from "vitest";
import { roomFrame, ROOM_W, ROOM_H, FRAME_BORDER } from "@/lib/room-frame";

const px = (p: string, of: number) => (parseFloat(p) / 100) * of;

/** The picture's own width / height inside the moulding. */
function pictureRatio(ratio: number | null) {
  const f = roomFrame(ratio);
  const w = px(f.width, ROOM_W);
  const h = px(f.height, ROOM_H);
  const border = (parseFloat(f.padding) / 100) * w;
  return { f, w, h, border, inner: (w - 2 * border) / (h - 2 * border) };
}

describe("roomFrame", () => {
  it.each([3.2, 2, 1.5, 1, 0.75, 0.5])("fits a %s:1 painting with no bands", (r) => {
    const { inner, border } = pictureRatio(r);
    expect(inner).toBeCloseTo(r, 1);
    expect(border).toBeCloseTo(FRAME_BORDER, 0);
  });

  it("gives a panorama a wide frame inside the clear wall", () => {
    const { f, w, h } = pictureRatio(3.2);
    expect(w).toBeGreaterThan(h * 2);
    expect(px(f.left, ROOM_W)).toBeGreaterThanOrEqual(455);
    expect(px(f.left, ROOM_W) + w).toBeLessThanOrEqual(945);
  });

  it("keeps a tall painting above the sofa", () => {
    const { f, h } = pictureRatio(0.4);
    expect(px(f.top, ROOM_H) + h).toBeLessThan(560);
  });

  it.each([null, 0, -1, NaN, Infinity])("falls back to the old box for %s", (r) => {
    const f = roomFrame(r as number | null);
    expect(px(f.width, ROOM_W)).toBeCloseTo(410, 0);
    expect(px(f.height, ROOM_H)).toBeCloseTo(300, 0);
  });
});
