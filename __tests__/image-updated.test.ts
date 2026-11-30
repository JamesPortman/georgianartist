import { describe, it, expect, vi, beforeEach } from "vitest";

const blob = vi.hoisted(() => ({ calls: [] as { url: string; token?: string }[], fail: false }));
vi.mock("@vercel/blob", () => ({
  head: async (url: string, opts?: { token?: string }) => {
    blob.calls.push({ url, token: opts?.token });
    if (blob.fail) throw new Error("BlobNotFoundError");
    return { uploadedAt: new Date("2026-11-30T02:23:00Z") };
  },
}));

import { formatUpdated, imageUploadedAt } from "@/lib/image-updated";

beforeEach(() => {
  blob.calls = [];
  blob.fail = false;
  process.env.PRIVATE_BLOB_READ_WRITE_TOKEN = "private-token";
});

describe("formatUpdated", () => {
  it("shows the time in Eastern Time, whatever the server's zone", () => {
    expect(formatUpdated(new Date("2026-11-30T02:23:00Z"))).toBe("Sun 29 Nov 2026, 9:23 pm ET");
  });

  it("follows daylight time in summer", () => {
    expect(formatUpdated(new Date("2026-07-01T16:05:00Z"))).toBe("Wed 1 Jul 2026, 12:05 pm ET");
  });
});

describe("imageUploadedAt", () => {
  it("asks the private store for a /media image, by its pathname", async () => {
    const d = await imageUploadedAt("/media/paintings/bruce-trail-epping-abc.jpg");
    expect(d?.toISOString()).toBe("2026-11-30T02:23:00.000Z");
    expect(blob.calls).toEqual([{ url: "paintings/bruce-trail-epping-abc.jpg", token: "private-token" }]);
  });

  it("asks the public store for a public Blob URL, without its query string", async () => {
    await imageUploadedAt("https://store.public.blob.vercel-storage.com/catalogue/paintings/x.jpg?v=2");
    expect(blob.calls).toEqual([{ url: "https://store.public.blob.vercel-storage.com/catalogue/paintings/x.jpg", token: undefined }]);
  });

  it("is null, and asks nothing, for no image or a path outside the stores", async () => {
    expect(await imageUploadedAt(null)).toBeNull();
    expect(await imageUploadedAt("/paintings/old.jpg")).toBeNull();
    expect(await imageUploadedAt("/media/backups/db.json")).toBeNull();
    expect(blob.calls).toEqual([]);
  });

  it("is null when the store can't answer, rather than breaking the edit page", async () => {
    blob.fail = true;
    expect(await imageUploadedAt("/media/paintings/gone.jpg")).toBeNull();
  });

  it("is null for a /media image when there is no private store", async () => {
    delete process.env.PRIVATE_BLOB_READ_WRITE_TOKEN;
    expect(await imageUploadedAt("/media/paintings/x.jpg")).toBeNull();
    expect(blob.calls).toEqual([]);
  });
});
