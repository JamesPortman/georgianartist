"use client";

import { useState } from "react";
import Image from "next/image";
import { roomFrame } from "@/lib/room-frame";

/**
 * "In a Room" view rendered with CSS — composites the painting onto the neutral
 * room photo. Used for paintings without a pre-generated mockup file. The
 * frame takes the painting's own shape (`lib/room-frame.ts`), read from the
 * image once it loads, so a panorama gets a wide frame rather than white
 * bands above and below it.
 */
export default function RoomView({ src, alt }: { src: string; alt: string }) {
  const [ratio, setRatio] = useState<number | null>(null);
  const frame = roomFrame(ratio);

  return (
    <div className="relative w-full" style={{ aspectRatio: "1600 / 1068" }}>
      <Image
        src="/neutral-room.jpg"
        alt=""
        fill
        className="object-cover"
        sizes="(max-width: 768px) 100vw, 50vw"
      />
      <div
        className="absolute"
        data-testid="room-frame"
        style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
      >
        {/* dark frame with a soft drop shadow; the painting fills it edge to edge */}
        <div
          className="relative w-full h-full bg-[#2b2b2b] shadow-[0_10px_24px_rgba(0,0,0,0.4)]"
          style={{ padding: frame.padding }}
        >
          <div className="relative w-full h-full">
            <Image
              src={src}
              alt={alt}
              fill
              className="object-cover"
              sizes="320px"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setRatio(img.naturalWidth / img.naturalHeight);
                }
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
