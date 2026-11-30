/**
 * Where the framed painting hangs in the CSS "In a Room" view
 * (app/products/[id]/RoomView.tsx), sized to the painting's own shape.
 *
 * The frame used to be one fixed box (410 × 300 px of the 1600 × 1068 room
 * photo) with the painting `object-contain`ed inside it, so a panorama sat in
 * a frame with wide white bands above and below it ("Top of Blue Mountain",
 * Nov 2026). Now the frame takes the painting's aspect ratio: roughly the same
 * picture area as before, hung from the same top line and centred over the
 * sofa, and kept inside the clear stretch of wall between the plant and the
 * dried grass on the dresser.
 *
 * All numbers are pixels of the room photo; the result is in percent of it.
 */

export const ROOM_W = 1600;
export const ROOM_H = 1068;

/** Frame moulding width, in room pixels (the old 4% of a 410 px frame). */
export const FRAME_BORDER = 16;
/** Top edge of every frame: the old box's top line. */
const TOP = 160;
/** Horizontal centre: the old box's centre, over the sofa. */
const CENTRE_X = 705;
/** Picture area of the old box, inside its moulding (378 × 268). */
const PICTURE_AREA = 378 * 268;
/** Clear wall: the plant's leaves start near x 455, the grass near x 945. */
const MAX_OUTER_W = 480;
/** Keeps a tall painting well clear of the sofa back (y ≈ 740). */
const MAX_OUTER_H = 380;

export interface RoomFrame {
  left: string;
  top: string;
  width: string;
  height: string;
  /** Moulding as CSS padding; a percentage of the frame's own width. */
  padding: string;
}

const pct = (v: number) => `${Math.round(v * 10000) / 100}%`;

/**
 * The frame for a painting `ratio` = width / height. Anything not a positive
 * finite number (unknown until the image loads) gets the old 410 × 300 box.
 */
export function roomFrame(ratio: number | null | undefined): RoomFrame {
  const r = typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0 ? ratio : 378 / 268;
  const b2 = FRAME_BORDER * 2;

  // Same picture area as before, then shrink (never stretch) to fit the wall.
  let w = Math.sqrt(PICTURE_AREA * r);
  let h = w / r;
  const scale = Math.min(1, (MAX_OUTER_W - b2) / w, (MAX_OUTER_H - b2) / h);
  w *= scale;
  h *= scale;

  const outerW = w + b2;
  const outerH = h + b2;
  return {
    left: pct((CENTRE_X - outerW / 2) / ROOM_W),
    top: pct(TOP / ROOM_H),
    width: pct(outerW / ROOM_W),
    height: pct(outerH / ROOM_H),
    padding: pct(FRAME_BORDER / outerW),
  };
}
