/**
 * Netease Cloud Music API client.
 *
 * Wraps a NeteaseCloudMusicApi instance (typically deployed as a Vercel serverless
 * function or self-hosted). Configure NETEASE_API_BASE in .env to point to your
 * instance, e.g. http://localhost:3000 or https://your-project.vercel.app.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE  = process.env.NETEASE_API_BASE || 'http://localhost:3000';

function getCookie() {
  // Prefer env var, fall back to cookie file (dotenv truncates long values)
  const fromEnv = process.env.NETEASE_COOKIE;
  if (fromEnv && fromEnv.length > 2000) return fromEnv;
  try {
    const fromFile = fs.readFileSync(path.join(__dirname, '../data/netease_cookie.txt'), 'utf8').trim();
    if (fromFile && fromFile.length > 2000) return fromFile;
  } catch {}
  return fromEnv || '';
}

async function api(endpoint, params = {}) {
  const cookie = getCookie();

  const url = new URL(`${BASE}${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { ...(cookie ? { cookie } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Netease API ${res.status}: ${res.statusText}`);
  return res.json();
}

function normalizeSong(s) {
  return {
    id: s.id,
    title: s.name ?? '',
    artist: (s.ar ?? s.artists ?? []).map(a => a.name).join(', '),
    album: s.al?.name ?? s.album?.name ?? '',
    duration: s.dt ?? s.duration ?? 0,
    artworkUrl: s.al?.picUrl ?? s.album?.picUrl ?? null,
  };
}

/**
 * Search songs by keyword. Returns up to `limit` normalized results.
 */
export async function searchSongs(query, limit = 10) {
  const data = await api('/search', { keywords: query, type: 1, limit });
  const songs = data?.result?.songs ?? [];
  return songs.slice(0, limit).map(normalizeSong);
}

/**
 * Get a playable stream URL for a song. Returns { url, br, size } or null.
 */
export async function getSongUrl(songId) {
  const data = await api('/song/url/v1', { id: songId, level: 'standard' });
  const song = data?.data?.[0];
  return song?.url ? { url: song.url, br: song.br, size: song.size, freeTrialInfo: song.freeTrialInfo ?? null } : null;
}

/**
 * Get song details for one or more song IDs.
 */
export async function getSongDetail(songIds) {
  const ids = Array.isArray(songIds) ? songIds.join(',') : songIds;
  const data = await api('/song/detail', { ids });
  return (data?.songs ?? []).map(normalizeSong);
}

/**
 * Get lyrics for a song. Returns { lyric, tlyric }.
 */
export async function getLyric(songId) {
  const data = await api('/lyric', { id: songId });
  return {
    lyric: data?.lrc?.lyric ?? '',
    tlyric: data?.tlyric?.lyric ?? '',
  };
}

/**
 * Get daily recommended songs (requires authenticated cookie).
 */
export async function getRecommendations() {
  const data = await api('/recommend/songs');
  return (data?.data?.dailySongs ?? []).map(normalizeSong);
}

/**
 * Get playlist detail by playlist ID.
 */
export async function getPlaylistDetail(playlistId) {
  const data = await api('/playlist/detail', { id: playlistId });
  return (data?.playlist?.tracks ?? []).map(t => normalizeSong(t));
}
