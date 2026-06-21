import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.SEENS_DATA_DIR ?? path.join(__dirname, '../data');
const DB_PATH  = path.join(DATA_DIR, 'state.db');

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// ─── Schema ───────────────────────────────────────────────────────────────────
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS messages (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    role     TEXT NOT NULL,
    content  TEXT NOT NULL,
    ts       INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id  TEXT,
    source    TEXT NOT NULL,
    title     TEXT NOT NULL,
    artist    TEXT,
    played_at INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS prefs (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS plan (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    date          TEXT NOT NULL UNIQUE,
    schedule_json TEXT NOT NULL,
    created_at    INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS feedback (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id   TEXT,
    title      TEXT NOT NULL,
    artist     TEXT NOT NULL DEFAULT '',
    rating     TEXT NOT NULL CHECK(rating IN ('like','dislike')),
    created_at INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(title, artist)
  );

  CREATE TABLE IF NOT EXISTS skips (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id   TEXT,
    title      TEXT NOT NULL,
    artist     TEXT NOT NULL DEFAULT '',
    skipped_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
`);

// ─── Prefs ────────────────────────────────────────────────────────────────────
export function getPref(key, fallback = null) {
  const row = db.prepare('SELECT value FROM prefs WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setPref(key, value) {
  db.prepare('INSERT OR REPLACE INTO prefs (key, value) VALUES (?, ?)').run(key, String(value));
}

// ─── Messages ─────────────────────────────────────────────────────────────────
export function addMessage(role, content) {
  db.prepare('INSERT INTO messages (role, content) VALUES (?, ?)').run(role, content);
}

export function getRecentMessages(limit = 10) {
  return db.prepare('SELECT role, content FROM messages ORDER BY id DESC LIMIT ?').all(limit).reverse();
}

const SESSION_MOODS  = ['nostalgic','energetic','dreamy','melancholic','uplifting','introspective','euphoric','raw'];
const SESSION_LENSES = ['deep cut','B-side','underrated gem','recent release','live version era','debut album feel'];
const MOOD_LABELS = {
  nostalgic: 'nostalgic', energetic: 'high energy', dreamy: 'dreamy',
  melancholic: 'melancholic', uplifting: 'happy', introspective: 'reflective',
  euphoric: 'euphoric', raw: 'raw', calm: 'calm', focused: 'focused',
};

export function setSessionStart() {
  const now = new Date();
  setPref('session.started_at', String(Math.floor(Date.now() / 1000)));
  setPref('session.context', '');
  setPref('session.mood_seed', SESSION_MOODS[now.getMinutes() % SESSION_MOODS.length]);
  setPref('session.mood_lens', SESSION_LENSES[Math.floor(now.getSeconds() / 10) % SESSION_LENSES.length]);
}

export function getSessionMood() {
  return {
    seed: getPref('session.mood_seed') || SESSION_MOODS[new Date().getMinutes() % SESSION_MOODS.length],
    lens: getPref('session.mood_lens') || SESSION_LENSES[Math.floor(new Date().getSeconds() / 10) % SESSION_LENSES.length],
  };
}

export function getSessionMoodLabel() {
  const energyPref = getPref('mood.energy', 'auto');
  if (energyPref && energyPref !== 'auto') return MOOD_LABELS[energyPref] ?? energyPref;
  const { seed } = getSessionMood();
  return MOOD_LABELS[seed] ?? seed;
}

export function getSessionContext() {
  return getPref('session.context', '') || null;
}

export function setSessionContext(context) {
  if (typeof context === 'string' && context.trim()) {
    setPref('session.context', context.trim());
  }
}

export function getSessionMessages(max = 30) {
  const startedAt = parseInt(getPref('session.started_at', '0')) || 0;
  if (!startedAt) return getRecentMessages(max);
  return db.prepare(
    'SELECT role, content FROM messages WHERE ts >= ? ORDER BY id DESC LIMIT ?'
  ).all(startedAt, max).reverse();
}

// Reset session state — called on server startup.
export function clearSession() {
  db.prepare("INSERT OR REPLACE INTO prefs (key, value) VALUES ('session.started_at', '0')").run();
  db.prepare("INSERT OR REPLACE INTO prefs (key, value) VALUES ('session.context', '')").run();
}

// ─── Plays ────────────────────────────────────────────────────────────────────
export function getRecentPlays(limit = 20) {
  return db.prepare('SELECT * FROM plays ORDER BY played_at DESC LIMIT ?').all(limit);
}

export function recordPlay({ trackId, source, title, artist }) {
  db.prepare('INSERT INTO plays (track_id, source, title, artist) VALUES (?, ?, ?, ?)').run(
    trackId ?? null, source ?? 'netease', title, artist ?? ''
  );
}

// ─── Feedback ──────────────────────────────────────────────────────────────────
export function recordFeedback({ videoId, title, artist, rating }) {
  db.prepare(`
    INSERT INTO feedback (video_id, title, artist, rating)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(title, artist) DO UPDATE
      SET rating = excluded.rating, video_id = excluded.video_id, created_at = unixepoch()
  `).run(videoId ?? null, title, artist ?? '', rating);
}

export function recordSkip({ videoId, title, artist }) {
  db.prepare('INSERT INTO skips (video_id, title, artist) VALUES (?, ?, ?)')
    .run(videoId ?? null, title, artist ?? '');
}

export function getRecentFeedback(limit = 40) {
  return db.prepare(
    'SELECT title, artist, rating FROM feedback ORDER BY created_at DESC LIMIT ?'
  ).all(limit);
}

export function getArtistFeedback() {
  return db.prepare(`
    SELECT
      artist,
      SUM(CASE WHEN rating = 'like'    THEN 1 ELSE 0 END) AS likes,
      SUM(CASE WHEN rating = 'dislike' THEN 1 ELSE 0 END) AS dislikes
    FROM feedback
    WHERE trim(artist) != ''
    GROUP BY lower(trim(artist))
    ORDER BY likes DESC, dislikes DESC
  `).all();
}

export function getRecentSkips(limit = 30) {
  return db.prepare(`
    SELECT title, artist, COUNT(*) AS skip_count
    FROM skips
    WHERE skipped_at >= unixepoch() - 7 * 86400
    GROUP BY lower(title), lower(artist)
    ORDER BY skip_count DESC
    LIMIT ?
  `).all(limit);
}

export function getTemporalPlayProfile() {
  const rows = db.prepare(`
    SELECT title, artist, played_at FROM plays
    WHERE played_at >= unixepoch() - 60 * 86400
    ORDER BY played_at DESC
  `).all();

  // Group by day-of-week + time slot
  const slots = {};
  const DAYS = ['周日','周一','周二','周三','周四','周五','周六'];
  const slotLabels = { morning: '早晨 (6-10)', afternoon: '下午 (10-16)', evening: '晚间 (16-22)', night: '深夜 (22-6)' };

  for (const row of rows) {
    const d = new Date(row.played_at * 1000);
    const day = DAYS[d.getDay()];
    const h = d.getHours();
    let slot;
    if (h >= 6 && h < 10) slot = 'morning';
    else if (h >= 10 && h < 16) slot = 'afternoon';
    else if (h >= 16 && h < 22) slot = 'evening';
    else slot = 'night';
    const key = `${day} ${slot}`;
    if (!slots[key]) slots[key] = {};
    const artistKey = row.artist || 'Unknown';
    slots[key][artistKey] = (slots[key][artistKey] || 0) + 1;
  }

  const lines = [];
  for (const [key, artists] of Object.entries(slots)) {
    const top = Object.entries(artists).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a]) => a);
    if (top.length) lines.push(`- **${key}**: ${top.join(', ')}`);
  }
  return lines.length ? lines.join('\n') : '';
}

// ─── Taste update trigger ─────────────────────────────────────────────────────

export function shouldUpdateTaste() {
  const lastUpdated = parseInt(getPref('taste.last_updated', '0')) || 0;
  const now = Math.floor(Date.now() / 1000);

  // Minimum 6 hours between updates
  if (now - lastUpdated < 6 * 3600) return false;

  // Count plays since last update
  const newPlays = db.prepare(
    'SELECT COUNT(*) AS cnt FROM plays WHERE played_at > ?'
  ).get(lastUpdated)?.cnt ?? 0;

  // Count feedback since last update
  const newFeedback = db.prepare(
    'SELECT COUNT(*) AS cnt FROM feedback WHERE created_at > ?'
  ).get(lastUpdated)?.cnt ?? 0;

  return newPlays >= 20 || newFeedback >= 5;
}

export function markTasteUpdated() {
  setPref('taste.last_updated', String(Math.floor(Date.now() / 1000)));
}

// ─── 跳过键标记（跨请求协调） ─────────────────────────────────────────────────
let _lastSkippedKey = null;
export function markRerankerSkip(key) { _lastSkippedKey = key; }
export function consumeAndClearSkipKey() {
  const k = _lastSkippedKey;
  _lastSkippedKey = null;
  return k;
}

// ─── Plan ─────────────────────────────────────────────────────────────────────
export function savePlan(date, schedule) {
  db.prepare('INSERT OR REPLACE INTO plan (date, schedule_json) VALUES (?, ?)').run(date, JSON.stringify(schedule));
}

export function getTodayPlan() {
  const today = new Date().toISOString().slice(0, 10);
  const row = db.prepare('SELECT * FROM plan WHERE date = ?').get(today);
  return row ? JSON.parse(row.schedule_json) : null;
}

export default db;
