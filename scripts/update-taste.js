#!/usr/bin/env node
/**
 * update-taste.js — AI-driven taste profile updater.
 *
 * Analyzes recent listening data + feedback + chat and updates USER/taste.md.
 *
 * Run:  node scripts/update-taste.js
 *
 * Can be called:
 *  - Manually (node scripts/update-taste.js)
 *  - Automatically (every ~20 plays, every ~5 feedbacks, min 6h apart)
 *  - Via API  (POST /api/settings/taste/update)
 */

import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.SEENS_DATA_DIR ?? path.join(ROOT, 'data');
const USER_DIR = process.env.SEENS_USER_DIR ?? path.join(ROOT, 'USER');
const DB_PATH = path.join(DATA_DIR, 'state.db');
const TASTE_PATH = path.join(USER_DIR, 'taste.md');
const BACKUP_PATH = path.join(USER_DIR, 'taste.backup.md');

const db = new Database(DB_PATH, { readonly: true });

// ─── Data Collectors ──────────────────────────────────────────────────────────

function readCurrentTaste() {
  try { return fs.readFileSync(TASTE_PATH, 'utf8'); }
  catch { return '(No taste profile yet)'; }
}

function getRecentPlays(limit = 100) {
  return db.prepare(
    'SELECT title, artist, played_at FROM plays ORDER BY played_at DESC LIMIT ?'
  ).all(limit);
}

function getRecentFeedback(limit = 40) {
  return db.prepare(
    'SELECT title, artist, rating FROM feedback ORDER BY created_at DESC LIMIT ?'
  ).all(limit);
}

function getRecentSkips(limit = 30) {
  return db.prepare(`
    SELECT title, artist, COUNT(*) AS skip_count
    FROM skips
    WHERE skipped_at >= unixepoch() - 7 * 86400
    GROUP BY lower(title), lower(artist)
    ORDER BY skip_count DESC LIMIT ?
  `).all(limit);
}

function getRecentChat(limit = 20) {
  return db.prepare(
    'SELECT role, content FROM messages ORDER BY id DESC LIMIT ?'
  ).all(limit).reverse();
}

// ─── Prompt Builder ───────────────────────────────────────────────────────────

function buildPrompt(currentTaste, plays, feedback, skips, chat) {
  const playedList = plays.map(p =>
    `- "${p.title}" by ${p.artist || 'Unknown'} (${new Date(p.played_at * 1000).toLocaleDateString('zh-CN')})`
  ).join('\n');

  const liked = feedback.filter(f => f.rating === 'like');
  const disliked = feedback.filter(f => f.rating === 'dislike');
  const likedList = liked.map(f => `- 👍 "${f.title}" by ${f.artist}`).join('\n') || '(none)';
  const dislikedList = disliked.map(f => `- 👎 "${f.title}" by ${f.artist}`).join('\n') || '(none)';
  const skipList = skips.map(s =>
    `- "${s.title}" by ${s.artist} (skipped ${s.skip_count}×)`
  ).join('\n') || '(none)';

  const chatLines = chat.map(m => `[${m.role}] ${m.content.slice(0, 300)}`).join('\n\n');

  return `You are a music taste analyst for a personal AI radio DJ. Review this user's recent listening behavior and update their taste profile.

## Current Taste Profile
${currentTaste}

## Recent Plays (last ${plays.length})
${playedList}

## Explicit Feedback
### Liked tracks:
${likedList}

### Disliked tracks:
${dislikedList}

### Skipped tracks (past 7 days):
${skipList}

## Recent Conversations About Music
${chatLines || '(no recent conversations)'}

## Instructions
Update the taste profile above. Guidelines:
1. **Keep existing preferences** that still apply — never remove something just because the user hasn't listened to it recently
2. **Add new discoveries**: if the user is consistently playing new artists/genres, add them
3. **Note aversions**: if the user dislikes or consistently skips a genre/artist, add it to "What I Avoid"
4. **Update mood mappings**: if listening patterns suggest a new mood-to-genre link, add it
5. **Be conservative**: only make changes when there's clear signal (3+ plays of a new genre, explicit likes, etc.)
6. **Maintain the same format**: genres, artists, mood mappings in the same Markdown style
7. **Use Chinese** for descriptions (简体中文)
8. **Keep artist names and song titles** in their original language

Output ONLY the updated taste.md content. No markdown fences, no "here's the updated profile", no explanations — just the raw Markdown content.`;
}

// ─── AI Call ──────────────────────────────────────────────────────────────────

function callAI(prompt) {
  return new Promise((resolve, reject) => {
    const bin = process.env.CLAUDE_BIN ?? 'claude';
    const args = ['-p', prompt, '--no-session-persistence'];

    const proc = spawn(bin, args, {
      env: { ...process.env, CLAUDE_CODE_ENABLE_JSON_SCHEMA: '0' },
      timeout: 120_000,
    });

    let stdout = '', stderr = '';
    proc.stdout.on('data', d => stdout += d);
    proc.stderr.on('data', d => stderr += d);

    proc.on('close', code => {
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${stderr.slice(0, 300)}`));
      resolve(stdout.trim());
    });
    proc.on('error', reject);
  });
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('[TasteUpdater] Reading current taste profile...');
  const currentTaste = readCurrentTaste();

  console.log('[TasteUpdater] Collecting listening data...');
  const plays = getRecentPlays(100);
  const feedback = getRecentFeedback(40);
  const skips = getRecentSkips(30);
  const chat = getRecentChat(20);

  const totalSignal = plays.length + feedback.length + skips.length;
  console.log(`[TasteUpdater] Data: ${plays.length} plays, ${feedback.length} feedback, ${skips.length} skip groups, ${chat.length} messages`);

  if (totalSignal === 0) {
    console.log('[TasteUpdater] No data to analyze — skipping.');
    process.exit(0);
  }

  const prompt = buildPrompt(currentTaste, plays, feedback, skips, chat);
  console.log(`[TasteUpdater] Prompt built (${prompt.length} chars). Calling AI...`);

  try {
    const newTaste = await callAI(prompt);
    console.log(`[TasteUpdater] AI responded (${newTaste.length} chars).`);

    // Validate: must contain markdown-like content
    if (newTaste.length < 50 || !newTaste.includes('#')) {
      console.error('[TasteUpdater] Output looks invalid (too short or no markdown). Aborting.');
      console.error('[TasteUpdater] Raw output:', newTaste.slice(0, 500));
      process.exit(1);
    }

    // Backup
    if (fs.existsSync(TASTE_PATH)) {
      fs.copyFileSync(TASTE_PATH, BACKUP_PATH);
      console.log('[TasteUpdater] Backup saved to taste.backup.md');
    }

    // Write
    fs.mkdirSync(path.dirname(TASTE_PATH), { recursive: true });
    fs.writeFileSync(TASTE_PATH, newTaste + '\n', 'utf8');
    console.log('[TasteUpdater] ✓ taste.md updated successfully.');

    // Show diff summary
    const oldLines = currentTaste.split('\n').length;
    const newLines = newTaste.split('\n').length;
    console.log(`[TasteUpdater] Diff: ${oldLines} → ${newLines} lines.`);

  } catch (err) {
    console.error('[TasteUpdater] Error:', err.message);
    process.exit(1);
  }
}

export default main;

// Run directly if called as script
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\//, ''))) {
  main();
}
