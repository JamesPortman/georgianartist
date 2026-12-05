/**
 * Make and upload a film's reel cut: the finished painting held for three
 * seconds, then the film (lib/reel-intro.ts says why). Shared by
 * scripts/publish-films.ts, which cuts each film as it publishes it, and
 * scripts/instagram/make-reel-cuts.ts, which cuts the films already published.
 *
 * Needs ffmpeg and ffprobe (`brew install ffmpeg`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { put } from "@vercel/blob";
import { blobToken } from "./blob-token";
import { reelCutPathname, reelIntroArgs, REEL_INTRO_SECONDS, type FilmProbe } from "../lib/reel-intro";

function probeDuration(file: string): number {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file,
  ]).toString().trim();
  return Number(out);
}

export function probeFilm(file: string): FilmProbe {
  const json = JSON.parse(
    execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]).toString()
  ) as { streams: { codec_type: string; width?: number; height?: number; r_frame_rate?: string }[] };
  const video = json.streams.find((s) => s.codec_type === "video");
  if (!video?.width || !video.height || !video.r_frame_rate) {
    throw new Error(`${file}: no video stream ffprobe can read`);
  }
  return {
    width: video.width,
    height: video.height,
    frameRate: video.r_frame_rate,
    hasAudio: json.streams.some((s) => s.codec_type === "audio"),
  };
}

/** Write the reel cut to a temp file and check its length; returns the path. */
export function makeReelCut(filmPath: string, posterPath: string): string {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reel-cut-")), "reel.mp4");
  const probe = probeFilm(filmPath);
  execFileSync("ffmpeg", reelIntroArgs({ poster: posterPath, film: filmPath, out, probe }));

  // The cut should be the film plus the still. Anything else means the concat
  // went wrong (a dropped stream, a truncated film), so refuse to upload it.
  const want = probeDuration(filmPath) + REEL_INTRO_SECONDS;
  const got = probeDuration(out);
  if (!(Math.abs(got - want) < 0.5)) {
    throw new Error(`reel cut is ${got.toFixed(2)}s, expected about ${want.toFixed(2)}s — not uploading`);
  }
  return out;
}

/** Cut and upload; returns the reel cut's public Blob URL. */
export async function publishReelCut(opts: {
  filmPath: string;
  posterPath: string;
  /** The film's Blob URL: the cut's path is derived from it. */
  videoUrl: string;
}): Promise<string> {
  const cut = makeReelCut(opts.filmPath, opts.posterPath);
  const blob = await put(reelCutPathname(opts.videoUrl), fs.readFileSync(cut), {
    token: blobToken(),
    access: "public", contentType: "video/mp4", addRandomSuffix: false, allowOverwrite: true,
  });
  return blob.url;
}
