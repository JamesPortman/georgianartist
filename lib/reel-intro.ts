/**
 * Reels open on the finished painting.
 *
 * A making-of film starts on a blank canvas, and on Instagram the first frame
 * is what stops a thumb mid-scroll (and is the reel's default cover). So the
 * reel is not the film as the site shows it: it is the film with the finished
 * painting, its poster, held for REEL_INTRO_SECONDS in front (owner's request,
 * 5 Dec 2026). The site's own player still shows the plain film.
 *
 * The cut is made with ffmpeg on the artist's Mac (scripts/reel-cut.ts), never
 * in a serverless function, and stored on the MakingOf row as `reelUrl`. Its
 * Blob path is derived from the film's own file name, so a cut made from an
 * older film can be recognised as stale (`currentReelUrl`) when the film is
 * republished under a new `-v<n>` path.
 *
 * This module is pure so the rules and the ffmpeg command line can be tested
 * without ffmpeg.
 */

export const REEL_INTRO_SECONDS = 3;

/** The file part of a URL, without query string. */
function fileOf(url: string): string {
  return url.split("?")[0] ?? url;
}

/**
 * Where the reel cut of a film lives on Blob: `making-of/reels/<film>-intro.mp4`,
 * `<film>` being the film's own file name. A republished film has a new file
 * name, so its cut gets a new path too, and the CDN never serves an old cut.
 */
export function reelCutPathname(videoUrl: string): string {
  const name = fileOf(videoUrl).split("/").pop() ?? "";
  const stem = name.replace(/\.mp4$/i, "");
  if (!stem) throw new Error(`Not a film URL: ${videoUrl}`);
  return `making-of/reels/${stem}-intro.mp4`;
}

/**
 * Where a film's reel cut is uploaded: the same public Blob store as the film,
 * at reelCutPathname(). Lets the site find a cut uploaded from the Mac whose
 * database write didn't reach production (adoptUploadedCuts in
 * app/actions/instagram.ts).
 */
export function expectedReelUrl(videoUrl: string): string {
  return new URL(reelCutPathname(videoUrl), new URL(videoUrl).origin).href;
}

/**
 * The film's reel cut, if it was made from the film the row holds now; null
 * when there is none or it was cut from an earlier version of the film.
 */
export function currentReelUrl(film: { videoUrl: string; reelUrl?: string | null }): string | null {
  if (!film.reelUrl) return null;
  let path: string;
  try {
    path = new URL(fileOf(film.reelUrl)).pathname.replace(/^\/+/, "");
  } catch {
    return null;
  }
  return path === reelCutPathname(film.videoUrl) ? film.reelUrl : null;
}

export type FilmProbe = {
  width: number;
  height: number;
  /** As ffprobe reports it, e.g. "30/1" or "30000/1001", so fractional rates survive. */
  frameRate: string;
  hasAudio: boolean;
};

/**
 * ffmpeg arguments that put the poster, fitted to the film's frame, in front of
 * the film for REEL_INTRO_SECONDS. The still is silent; the film's soundtrack
 * starts with the film. Re-encodes (a still can't be stream-copied in front of
 * H.264), with moov at the front so Meta and players start fetching at once.
 */
export function reelIntroArgs(opts: {
  poster: string;
  film: string;
  out: string;
  probe: FilmProbe;
  seconds?: number;
}): string[] {
  const { poster, film, out, probe } = opts;
  const seconds = opts.seconds ?? REEL_INTRO_SECONDS;
  const { width: w, height: h, frameRate: fps } = probe;
  if (!(w > 0 && h > 0)) throw new Error(`Bad film size ${w}x${h}`);
  // libx264 with yuv420p needs even dimensions.
  if (w % 2 || h % 2) throw new Error(`Film size ${w}x${h} is not even`);

  const fit = `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`;
  const filters = [
    `[0:v]${fit},setsar=1,fps=${fps},format=yuv420p[still]`,
    `[1:v]scale=${w}:${h},setsar=1,fps=${fps},format=yuv420p[film]`,
  ];
  const maps = ["-map", "[v]"];
  if (probe.hasAudio) {
    filters.push(
      `anullsrc=r=48000:cl=stereo,atrim=duration=${seconds}[hush]`,
      `[1:a]aresample=48000,aformat=channel_layouts=stereo[sound]`,
      `[still][hush][film][sound]concat=n=2:v=1:a=1[v][a]`
    );
    maps.push("-map", "[a]");
  } else {
    filters.push(`[still][film]concat=n=2:v=1:a=0[v]`);
  }

  return [
    "-nostdin", "-v", "error", "-y",
    "-loop", "1", "-framerate", fps, "-t", String(seconds), "-i", poster,
    "-i", film,
    "-filter_complex", filters.join(";"),
    ...maps,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    ...(probe.hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : []),
    "-movflags", "+faststart",
    out,
  ];
}
