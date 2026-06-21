/**
 * Resolve AI song suggestions → playable Netease track data.
 *
 * Strategy:
 *   1. Search Netease by title + artist
 *   2. Get playable stream URL for the best match
 */

import { searchSongs, getSongUrl } from '../src/netease.js';

export async function resolveTracks(tracks) {
  const resolved = await Promise.all(tracks.map(resolveOne));
  return resolved.filter(Boolean);
}

export async function resolveTracksOrdered(tracks) {
  const resolved = await Promise.all(tracks.map(async (t) => {
    const r = await resolveOne(t);
    return r ?? { ...t, source: 'netease' };
  }));
  return resolved;
}

async function resolveOne(track) {
  // Plugin and connector tracks with a direct streamUrl — skip lookup
  if ((track.source === 'plugin' || track.source?.startsWith('connector:')) && track.streamUrl) {
    return track;
  }

  const query = `${track.artist ?? ''} ${track.title ?? ''}`.trim();
  if (!query) return null;

  try {
    const results = await searchSongs(query, 5);
    if (!results.length) {
      console.warn(`[Resolver] Netease: no results for "${query}"`);
      return null;
    }

    // Score results by artist+title word overlap, prefer higher-scored matches
    const scored = results.map(r => ({ ...r, _score: matchScore(track, r) }));
    scored.sort((a, b) => b._score - a._score);
    const best = scored[0];

    const url = await getSongUrl(best.id);
    if (!url?.url) {
      console.warn(`[Resolver] Netease: no stream URL for "${best.title}" (id=${best.id})`);
      return null;
    }

    console.log(`[Resolver] ✓ "${query}" → netease:${best.id} "${best.title}" by ${best.artist}`);
    return {
      ...track,
      neteaseId: best.id,
      resolvedTitle: best.title,
      resolvedArtist: best.artist,
      streamUrl: `/api/stream/${best.id}`,
      artworkUrl: best.artworkUrl,
      source: 'netease',
    };
  } catch (err) {
    console.warn(`[Resolver] Netease: "${query}" — ${err.message}`);
    return null;
  }
}

function matchScore(track, result) {
  const artistWds = words(track.artist);
  const titleWds  = words(track.title);
  const hay = `${result.title} ${result.artist}`.toLowerCase();
  const artistHit = artistWds.length > 0 && artistWds.some(w => hay.includes(w));
  const titleHit  = titleWds.length  > 0 && titleWds.some(w => hay.includes(w));
  if (artistHit && titleHit) return 2;
  if (artistHit) return 1;
  if (titleHit)  return 0;
  return -1;
}

function words(s) {
  if (!s) return [];
  const stop = new Set(['the','and','feat','ft','vs','with','de','la','le','a','an','in','of','to','for']);
  return s.toLowerCase().split(/[\s,&()+]+/).filter(w => w.length > 1 && !stop.has(w));
}
