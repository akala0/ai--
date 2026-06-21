/**
 * GET /api/stream/:songId
 *
 * Proxies Netease Cloud Music stream URLs through this server.
 * The browser just does: <audio src="/api/stream/1234567">
 */

import express from 'express';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import fs from 'fs';
import path from 'path';
import { getSongUrl } from '../src/netease.js';

const router = express.Router();

// Cache resolved URLs for 20 minutes (Netease URLs typically expire in ~30 min)
const urlCache = new Map();
const inFlight = new Map();
const CACHE_TTL = 20 * 60 * 1000;

async function getNeteaseUrl(songId) {
  const cached = urlCache.get(songId);
  if (cached && Date.now() < cached.expires) return cached.url;
  if (inFlight.has(songId)) return inFlight.get(songId);

  const promise = (async () => {
    const info = await getSongUrl(songId);
    if (!info?.url) throw new Error('No stream URL');
    urlCache.set(songId, { url: info.url, expires: Date.now() + CACHE_TTL });
    return info.url;
  })();
  inFlight.set(songId, promise);
  try { return await promise; } finally { inFlight.delete(songId); }
}

const AUDIO_MIME = { '.mp3':'audio/mpeg', '.m4a':'audio/mp4', '.aac':'audio/aac', '.wav':'audio/wav', '.ogg':'audio/ogg', '.opus':'audio/ogg; codecs=opus' };

// GET /api/stream/local?path=... — serve a local file:// audio path over HTTP with Range support
router.get('/local', async (req, res) => {
  const filePath = req.query.path ? decodeURIComponent(req.query.path) : null;
  if (!filePath || !path.isAbsolute(filePath)) {
    return res.status(400).json({ error: 'path query param required (absolute path)' });
  }
  let stat;
  try { stat = await fs.promises.stat(filePath); } catch {
    return res.status(404).json({ error: 'File not found' });
  }
  const mime = AUDIO_MIME[path.extname(filePath).toLowerCase()] ?? 'audio/mpeg';
  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'no-store');

  if (req.headers.range) {
    const [s, e] = req.headers.range.replace(/bytes=/, '').split('-');
    const start = parseInt(s, 10);
    const end = e ? Math.min(parseInt(e, 10), stat.size - 1) : stat.size - 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Content-Length', end - start + 1);
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.status(200).setHeader('Content-Length', stat.size);
    fs.createReadStream(filePath).pipe(res);
  }
});

// GET /api/stream/proxy?url=... — proxy an external audio URL through the local server
router.get('/proxy', async (req, res) => {
  const { url } = req.query;

  if (url?.startsWith('file://')) {
    const filePath = decodeURIComponent(url.slice('file://'.length));
    return res.redirect(302, `/api/stream/local?path=${encodeURIComponent(filePath)}`);
  }

  if (!url || !/^https?:\/\//.test(url)) {
    return res.status(400).json({ error: 'url query param required (http/https or file://)' });
  }
  const upstreamHeaders = {};
  if (req.headers.range) upstreamHeaders['Range'] = req.headers.range;

  let upstream;
  try {
    upstream = await fetch(url, {
      headers: upstreamHeaders,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    return res.status(502).json({ error: err.message });
  }

  res.status(upstream.status);
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) res.setHeader(h.replace(/(^|-)\w/g, m => m.toUpperCase()), v);
  }
  res.setHeader('Cache-Control', 'no-store');

  try { await pipeline(Readable.fromWeb(upstream.body), res); } catch { /* client disconnect */ }
});

// GET /api/stream/:songId — redirect to Netease CDN URL
router.get('/:songId', async (req, res) => {
  const { songId } = req.params;
  if (!/^\d+$/.test(songId)) {
    return res.status(400).json({ error: 'Invalid songId' });
  }

  let audioUrl;
  try {
    audioUrl = await getNeteaseUrl(songId);
  } catch (err) {
    console.error(`[Stream] Netease resolve failed for ${songId}:`, err.message);
    return res.status(502).json({ error: err.message });
  }

  // ?proxy=1 — proxy through this server instead of redirecting to CDN
  if (req.query.proxy) {
    const upstreamHeaders = {};
    if (req.headers.range) upstreamHeaders['Range'] = req.headers.range;
    let upstream;
    try {
      upstream = await fetch(audioUrl, { headers: upstreamHeaders, signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      return res.status(502).json({ error: err.message });
    }
    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) res.setHeader(h.replace(/(^|-)\w/g, m => m.toUpperCase()), v);
    }
    res.setHeader('Cache-Control', 'no-store');
    try { await pipeline(Readable.fromWeb(upstream.body), res); } catch { /* client disconnect */ }
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  res.redirect(302, audioUrl);
});

export { getNeteaseUrl as getAudioUrl };

// Pre-warm the cache for a list of songIds (fire-and-forget)
export function prewarmCache(songIds) {
  for (const id of songIds) {
    if (!id) continue;
    const cached = urlCache.get(id);
    if (cached && Date.now() < cached.expires) continue;
    getNeteaseUrl(id).catch(err => console.warn(`[Stream] Prewarm failed ${id}:`, err.message));
  }
}

export default router;
