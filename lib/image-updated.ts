/**
 * When a work's image file was last uploaded, for the admin's edit page
 * ("Image file updated: Sun 29 Nov 2026, 9:23 pm ET" under Replace image).
 *
 * Read from the Blob store itself (`head()`'s uploadedAt), not a column: every
 * replacement uploads a new file, so the file's own upload time is the time the
 * image changed, and it is already there for every work, with no backfill.
 * `catalogue/` images show when they were copied to Blob (Oct 2026), since that
 * is when that file was written.
 */
import { head } from "@vercel/blob";
import { mediaPathname, privateBlobToken } from "@/lib/private-blob";

const PUBLIC_BLOB = /^https:\/\/[^/]+\.public\.blob\.vercel-storage\.com\//;

/** The upload time of a work's image, or null when it can't be read (never throws). */
export async function imageUploadedAt(url: string | null | undefined): Promise<Date | null> {
  if (!url) return null;
  try {
    const pathname = mediaPathname(url);
    if (pathname) {
      const token = privateBlobToken();
      return token ? (await head(pathname, { token })).uploadedAt : null;
    }
    if (PUBLIC_BLOB.test(url)) return (await head(url.split("?")[0] ?? url)).uploadedAt;
    return null;
  } catch {
    return null;
  }
}

/** "Sun 29 Nov 2026, 9:23 pm ET": the owner's time zone, whatever the server's. */
export function formatUpdated(d: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Toronto",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} ${String(parts.dayPeriod).toLowerCase()} ET`;
}
