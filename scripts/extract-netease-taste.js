#!/usr/bin/env node
/**
 * extract-netease-taste.js — 从网易云关注账号提取音乐口味
 *
 * 通过当前账号访问其关注的用户（情绪肇事逃逸，UID 294576126），
 * 抓取所有公开歌单的曲目数据，生成结构化的 taste 分析报告。
 *
 * 用法：
 *   node scripts/extract-netease-taste.js              # 生成分析报告
 *   node scripts/extract-netease-taste.js --sample 50   # 每个大歌单只采样 N 首
 *   node scripts/extract-netease-taste.js --apply       # 分析后自动更新 taste.md
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const BASE = process.env.NETEASE_API_BASE || 'http://localhost:3000';
const TARGET_UID = 294576126;
const TARGET_NAME = '情绪肇事逃逸';

function getCookie() {
  const fromEnv = process.env.NETEASE_COOKIE;
  if (fromEnv && fromEnv.length > 2000) return fromEnv;
  try {
    const fromFile = fs.readFileSync(path.join(ROOT, 'data/netease_cookie.txt'), 'utf8').trim();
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
    headers: cookie ? { cookie } : {},
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

// ─── Data Collection ──────────────────────────────────────────────────────────

async function getAllPlaylists(uid) {
  const data = await api('/user/playlist', { uid, limit: 50 });
  return data.playlist || [];
}

async function getPlaylistTracks(plId) {
  const data = await api('/playlist/detail', { id: plId });
  return (data?.playlist?.tracks ?? []).map(t => ({
    name: t.name,
    artist: (t.ar || []).map(a => a.name).join(', '),
    album: t.al?.name || '',
    id: t.id,
  }));
}

// ─── Analysis ─────────────────────────────────────────────────────────────────

function analyzeArtists(allTracks) {
  const count = {};
  for (const t of allTracks) {
    const artists = t.artist.split(', ').filter(a => a && a !== 'Unknown');
    for (const a of artists) {
      count[a] = (count[a] || 0) + 1;
    }
  }
  return Object.entries(count)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80);
}

function analyzeGenres(playlists, playlistTracks) {
  // Map playlist names to genre categories
  const genreMap = {
    '欧美流行': 'Western Pop/R&B',
    'rap': 'Western Hip-Hop/Rap',
    '华语rap': 'Chinese Hip-Hop/Rap',
    '粤语': 'Cantopop',
    '日语': 'J-Pop',
    '器乐电子': 'Instrumental/Electronic',
    '是沉默寡言的小朋友': 'Jazz/Standards',
    '是暴雨，是雪崩': 'Post-Rock/Emo',
    '是过期的牛奶，腐烂的橘子': 'Electronic/EDM',
    '是来不及告别的站台票': 'Neo-Classical/Ambient',
    '是被海浪冲在沙滩上的八爪鱼': 'K-Pop',
    '眉目如画': 'Cantopop Classics (张国荣)',
    '死亡诗社': 'Spoken Word/Poetry',
    '伍佰&China Blue精选集': 'Taiwanese Rock (伍佰)',
    '京剧': 'Chinese Opera (京剧)',
    '昆曲': 'Chinese Opera (昆曲)',
  };

  const genreProfile = [];
  for (const pl of playlists) {
    const genre = genreMap[pl.name] || null;
    if (genre && pl.trackCount > 0) {
      genreProfile.push({ genre, trackCount: pl.trackCount, playlistName: pl.name });
    }
  }
  return genreProfile.sort((a, b) => b.trackCount - a.trackCount);
}

// ─── AI Prompt Builder ────────────────────────────────────────────────────────

function buildTastePrompt(playlists, topArtists, genreProfile, sampleTracks) {
  const playlistSummary = playlists.map(p =>
    `- **${p.name}** (${p.trackCount} tracks)`
  ).join('\n');

  const artistSummary = topArtists.slice(0, 50).map(([name, count]) =>
    `- ${name} (${count} tracks)`
  ).join('\n');

  const genreSummary = genreProfile.map(g =>
    `- ${g.genre}: ~${g.trackCount} tracks (from "${g.playlistName}")`
  ).join('\n');

  // Sample tracks from key playlists
  const sampleSummary = Object.entries(sampleTracks)
    .map(([plName, tracks]) =>
      `### ${plName}\n${tracks.map(t => `- "${t.name}" // ${t.artist}`).join('\n')}`
    ).join('\n\n');

  return `You are analyzing the Netease Cloud Music profile of user "${TARGET_NAME}".

## Playlist Overview
${playlistSummary}

## Genre Distribution (inferred from playlist names)
${genreSummary}

## Top Artists (by total track count across all playlists)
${artistSummary}

## Sample Tracks from Key Playlists
${sampleSummary}

## Task
Based on the above data, produce a complete music taste profile in Chinese (简体中文). Follow this structure:

\`\`\`markdown
# My Music Taste

## Genres I Love
- Genre1 / Subgenre description (key artists)
- Genre2 / Subgenre description (key artists)
...

## What I Avoid
- (infer from absence patterns or explicit playlist themes)

## Favorite Artists
- Artist Name (context: why, which playlist)

## Favorite Mood-to-Music Mapping
- Mood → genres/artists

## Listening Patterns
- Time-based or context-based patterns if discernible
\`\`\`

IMPORTANT:
1. Be specific about Chinese music subgenres (Cantopop, Chinese indie rock, Taiwanese rock, Chinese rap etc.)
2. Note the special role of 伍佰 & China Blue — clearly a major influence
3. Note the huge 陈奕迅 collection (92 tracks in Cantopop playlist)
4. The "♡" playlist (208 tracks) is mostly lo-fi hip hop / chill beats — this is their comfort/relaxation music
5. Note the Hotel Books spoken-word emo obsession ("我是Plan B" is entirely Hotel Books)
6. 张国荣 has 136 tracks in the "眉目如画" playlist — massive superfan
7. Provide ALL output in Chinese (简体中文), but keep artist/song names in original language`;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const applyFlag = args.includes('--apply');
  const sampleSize = parseInt(args.find(a => a.startsWith('--sample='))?.split('=')[1] || '30');

  console.log(`[TasteExtract] Connecting to ${BASE}...`);
  console.log(`[TasteExtract] Target: ${TARGET_NAME} (UID: ${TARGET_UID})\n`);

  // Step 1: Get all playlists
  console.log('[1/4] Fetching playlist list...');
  const playlists = await getAllPlaylists(TARGET_UID);
  console.log(`  → ${playlists.length} playlists found\n`);

  // Step 2: Get tracks from ALL playlists (sample large ones)
  console.log('[2/4] Fetching tracks from each playlist...');
  const allTracks = [];
  const sampleTracks = {};

  for (const pl of playlists) {
    try {
      let tracks = await getPlaylistTracks(pl.id);
      const label = `${pl.name} (${pl.id})`;

      if (tracks.length > sampleSize && !['♡', '我是选项E', '我是Plan B'].includes(pl.name)) {
        // Sample for large playlists
        const step = Math.floor(tracks.length / sampleSize);
        const sampled = tracks.filter((_, i) => i % Math.max(step, 1) === 0).slice(0, sampleSize);
        sampleTracks[label] = sampled;
        allTracks.push(...sampled);
        console.log(`  → ${label}: ${tracks.length} tracks (sampled ${sampled.length})`);
      } else {
        sampleTracks[label] = tracks;
        allTracks.push(...tracks);
        console.log(`  → ${label}: ${tracks.length} tracks (full)`);
      }

      // Rate limit kindness
      await new Promise(r => setTimeout(r, 100));
    } catch (err) {
      console.warn(`  ⚠ ${pl.name}: ${err.message}`);
    }
  }

  console.log(`\n  Total tracks sampled: ${allTracks.length}\n`);

  // Step 3: Analyze
  console.log('[3/4] Analyzing...');
  const topArtists = analyzeArtists(allTracks);
  const genreProfile = analyzeGenres(playlists);
  const totalLibrarySize = playlists.reduce((sum, p) => sum + (p.trackCount || 0), 0);

  console.log(`  → Library: ~${totalLibrarySize} tracks across ${playlists.length} playlists`);
  console.log(`  → Unique artists in sample: ${new Set(allTracks.map(t => t.artist.split(', ')[0])).size}`);
  console.log(`  → Top artist: ${topArtists[0]?.[0]} (${topArtists[0]?.[1]} tracks in sample)`);
  console.log(`  → Genre categories: ${genreProfile.length}\n`);

  // Step 4: Generate report
  console.log('[4/4] Generating taste profile...');

  // Build a comprehensive data file first
  const dataDir = path.join(ROOT, 'USER');
  fs.mkdirSync(dataDir, { recursive: true });

  // Save raw analysis data
  const analysisData = {
    extractedAt: new Date().toISOString(),
    targetUid: TARGET_UID,
    targetName: TARGET_NAME,
    totalLibrarySize,
    playlistCount: playlists.length,
    sampledTracks: allTracks.length,
    topArtists: topArtists.slice(0, 50).map(([name, count]) => ({ name, count })),
    genreProfile: genreProfile.map(g => ({ genre: g.genre, trackCount: g.trackCount })),
    playlists: playlists.map(p => ({
      id: p.id,
      name: p.name,
      trackCount: p.trackCount || 0,
      description: p.description || '',
    })),
  };

  fs.writeFileSync(
    path.join(dataDir, 'netease-taste-data.json'),
    JSON.stringify(analysisData, null, 2),
    'utf8'
  );
  console.log('  → Raw analysis saved to USER/netease-taste-data.json');

  // Build prompt for AI and save it
  const prompt = buildTastePrompt(playlists, topArtists, genreProfile, sampleTracks);
  fs.writeFileSync(path.join(dataDir, 'netease-taste-prompt.md'), prompt, 'utf8');
  console.log('  → AI prompt saved to USER/netease-taste-prompt.md');

  // Print summary
  console.log('\n══════════════════════════════════════════════');
  console.log(`  ${TARGET_NAME} 音乐口味分析摘要`);
  console.log('══════════════════════════════════════════════');
  console.log(`\n  总曲库: ~${totalLibrarySize} 首 | ${playlists.length} 个歌单`);
  console.log(`\n  【流派分布】`);
  for (const g of genreProfile.slice(0, 12)) {
    const pct = ((g.trackCount / totalLibrarySize) * 100).toFixed(1);
    console.log(`    ${g.genre}: ~${g.trackCount} 首 (${pct}%)`);
  }
  console.log(`\n  【Top 20 艺人】`);
  for (const [name, count] of topArtists.slice(0, 20)) {
    console.log(`    ${name}: ${count} 首 (采样)`);
  }

  if (applyFlag) {
    console.log('\n  --apply 已指定，将通过 AI 更新 taste.md...');
    // Write a marker for the caller
    fs.writeFileSync(path.join(dataDir, '.taste-update-pending'), '1');
  }

  console.log('\n✅ Done. Next step: node scripts/update-taste.js (will use this data)');
  console.log('   Or run with --apply to update taste.md automatically.\n');
}

main().catch(err => {
  console.error('[TasteExtract] Fatal:', err.message);
  process.exit(1);
});
