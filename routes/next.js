import express from 'express';
import { getRecentPlays } from '../src/state.js';

const router = express.Router();

function getNextTrack() {
  const recent = getRecentPlays(1);
  return recent[0] ? {
    title:  recent[0].title ?? recent[0].resolvedTitle ?? '',
    artist: recent[0].artist ?? recent[0].resolvedArtist ?? '',
  } : null;
}

// GET /api/next — Service Worker prefetches the next track.
router.get('/', (req, res) => {
  res.json({ track: getNextTrack() });
});

// POST /api/next — Legacy PWA skip-next support.
router.post('/', (req, res) => {
  res.json({ track: getNextTrack() });
});

export default router;
