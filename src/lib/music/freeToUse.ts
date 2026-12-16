/**
 * Background music resolution for videos.
 *
 * Priority (first hit wins):
 *   1. Free To Use Music API — https://api.freetouse.com/v3/music/tracks
 *      (keyless, no login). A clean ambient/chill track is picked from the
 *      returned list and its attribution credit goes into the social caption.
 *   2. Local royalty-free bundle in /public/music/ (lo-fi / ambient mp3s,
 *      rotating by date) — used whenever the network request fails.
 *   3. (caller fallback) the synthesized beat in music/synth.ts.
 *
 * Every source is copyright-free/royalty-free and safe for Instagram Reels,
 * YouTube Shorts and Facebook.
 */

import fs from 'fs/promises';
import path from 'path';

const API_URL = process.env.FREE_TO_USE_MUSIC_API || 'https://api.freetouse.com/v3/music/tracks';
const PUBLIC_MUSIC_DIR = path.join(process.cwd(), 'public', 'music');

export interface BgmResult {
  buffer: Buffer;
  ext: 'mp3' | 'wav';
  /** attribution line for the social caption */
  credit: string;
  source: 'user-track' | 'freetouse-api' | 'local-bundle';
  title: string;
}

interface RawTrack {
  title?: string;
  name?: string;
  artist?: string;
  author?: string;
  attribution?: string;
  credit?: string;
  license?: string;
  tags?: string | string[];
  genre?: string;
  mood?: string;
  url?: string;
  download_url?: string;
  downloadUrl?: string;
  audio?: string;
  mp3?: string;
  stream?: string;
  file?: string;
}

const CHILL_HINTS = ['lofi', 'lo-fi', 'lo fi', 'ambient', 'chill', 'calm', 'relax', 'smooth', 'soft', 'piano', 'study', 'sleep', 'background', 'mellow', 'peaceful'];

function scoreChill(t: RawTrack): number {
  const hay = [t.title, t.name, t.genre, t.mood, Array.isArray(t.tags) ? t.tags.join(' ') : t.tags]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return CHILL_HINTS.reduce((s, k) => (hay.includes(k) ? s + 1 : s), 0);
}

function trackAudioUrl(t: RawTrack): string | null {
  for (const u of [t.download_url, t.downloadUrl, t.url, t.audio, t.mp3, t.stream, t.file]) {
    if (u && /^https?:\/\//.test(u) && !u.endsWith('.html')) return u;
  }
  return null;
}

function extractList(body: unknown): RawTrack[] {
  if (Array.isArray(body)) return body as RawTrack[];
  const b = body as { tracks?: unknown; data?: unknown; results?: unknown; music?: unknown };
  for (const k of ['tracks', 'data', 'results', 'music']) {
    const v = b?.[k as keyof typeof b];
    if (Array.isArray(v)) return v as RawTrack[];
  }
  return [];
}

/** Fetch + pick + download one chill track from the Free To Use Music API. */
export async function fetchFreeToUseTrack(): Promise<BgmResult | null> {
  try {
    const res = await fetch(API_URL, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (!res.ok) return null;
    const items = extractList(await res.json());
    if (items.length === 0) return null;
    const ranked = [...items]
      .map((t, i) => ({ t, i, s: scoreChill(t) }))
      .sort((a, b) => b.s - a.s || a.i - b.i);
    for (const { t } of ranked.slice(0, 3)) {
      const audioUrl = trackAudioUrl(t);
      if (!audioUrl) continue;
      const dl = await fetch(audioUrl, { signal: AbortSignal.timeout(25000) });
      if (!dl.ok) continue;
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length < 50_000) continue; // broken/silent placeholder
      const title = (t.title || t.name || 'Free To Use Music track').toString();
      const artist = (t.artist || t.author || '').toString();
      const credit =
        (t.attribution || t.credit || '').toString() ||
        `Music: ${title}${artist ? ` — ${artist}` : ''} (Free To Use Music)`;
      return { buffer: buf, ext: 'mp3', credit, source: 'freetouse-api', title };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The owner's DESIGNATED track (e.g. "Skins — KREZUS, Surreal_dvd") — any
 * /public/music/ file named skins* or user-track*. When present it ALWAYS
 * wins ("bas wahi music apply ho") and is excluded from the rotation.
 */
export async function designatedTrack(): Promise<BgmResult | null> {
  try {
    const files = (await fs.readdir(PUBLIC_MUSIC_DIR))
      .filter((f) => /^(skins|user-track)/i.test(f) && /\.(mp3|wav)$/i.test(f))
      .sort();
    if (files.length === 0) return null;
    const file = files[0];
    const buffer = await fs.readFile(path.join(PUBLIC_MUSIC_DIR, file));
    return {
      buffer,
      ext: /\.mp3$/i.test(file) ? 'mp3' : 'wav',
      credit: /^skins/i.test(file) ? 'Music: Skins — KREZUS, Surreal_dvd' : `Music: ${file.replace(/\.\w+$/, '')}`,
      source: 'user-track',
      title: /^skins/i.test(file) ? 'Skins — KREZUS, Surreal_dvd' : file,
    };
  } catch {
    return null;
  }
}

/** Read the rotating local royalty-free bundle track from /public/music/. */
export async function localBundleTrack(date: string): Promise<BgmResult | null> {
  try {
    const files = (await fs.readdir(PUBLIC_MUSIC_DIR))
      .filter((f) => /\.(mp3|wav)$/i.test(f) && !/^(skins|user-track)/i.test(f))
      .sort();
    if (files.length === 0) return null;
    let h = 0;
    for (let i = 0; i < date.length; i++) h = (h + date.charCodeAt(i) * (i + 3)) % 997;
    const file = files[h % files.length];
    const buffer = await fs.readFile(path.join(PUBLIC_MUSIC_DIR, file));
    return {
      buffer,
      ext: /\.(mp3)$/i.test(file) ? 'mp3' : 'wav',
      credit: `Music: royalty-free original — Machiavelli (${file.replace(/\.\w+$/, '')})`,
      source: 'local-bundle',
      title: file,
    };
  } catch {
    return null;
  }
}

/** Designated user track first, API second, local bundle third. Never throws — null means "use synth bed". */
export async function resolveBgm(date: string): Promise<BgmResult | null> {
  return (await designatedTrack()) ?? (await fetchFreeToUseTrack()) ?? (await localBundleTrack(date));
}
