import express from 'express';
import { getRecentPlays } from '../src/state.js';

const router = express.Router();

router.get('/', (req, res) => {
  const [lastPlayed] = getRecentPlays(1);
  const nowPlaying = lastPlayed ?? null;
  res.json({ nowPlaying });
});

export default router;
