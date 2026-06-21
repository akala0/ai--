import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getSessionMessages, getRecentPlays, getSessionMood, getSessionContext, getPref, getRecentFeedback, getArtistFeedback, getRecentSkips, getTemporalPlayProfile } from './state.js';
import { getWeatherContext } from './weather.js';
import { readUserFile } from './paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

function readFile(relPath) {
  try { return fs.readFileSync(path.join(ROOT, relPath), 'utf8'); }
  catch { return ''; }
}

// Assemble the system prompt from 6 fragments
export async function buildSystemPrompt(triggerType = 'user-chat', { agentMode = false } = {}) {
  // Fragment 1 — DJ Persona
  const persona = readFile('prompts/dj-persona.md');

  // Fragment 2 — User Taste (taste + routines + mood-rules)
  const tasteRaw = readUserFile('taste.md') || '(No taste profile yet)';
  const taste = tasteRaw.length > 2000 ? tasteRaw.slice(0, 2000) + '\n...(truncated)' : tasteRaw;
  const routines = readUserFile('routines.md');
  const moodRules = readUserFile('mood-rules.md');

  // Fragment 3 — Environment (time, day, season, weather, location, mood)
  const now = new Date();
  const { seed, lens } = getSessionMood();
  const userLocation = getPref('user.location', '').trim();
  const energyPref = getPref('mood.energy', 'auto');
  const moodLabel = energyPref && energyPref !== 'auto' ? energyPref : seed;
  const triggerLabel = { 'user-chat': '用户对话', 'auto-refill': '自动补歌', 'morning': '早安唤醒', 'evening': '晚间放松', 'night': '深夜收尾' }[triggerType] ?? triggerType;
  const envParts = [
    `当前时间：${now.toLocaleString('zh-CN', { weekday: 'long', hour: '2-digit', minute: '2-digit', hour12: false })}`,
    `季节：${getSeason(now)}`,
    `触发方式：${triggerLabel}`,
    `情绪基调：${moodLabel}（偏向：${lens}）`,
    ...(userLocation ? [`位置：${userLocation}`] : []),
  ];

  // Weather and calendar in parallel
  const [weather, calendar] = await Promise.all([
    getWeatherContext().catch(() => null),
    getFeishuCalendar().catch(() => null),
  ]);
  if (weather) envParts.push(`天气：${weather}`);
  const env = envParts.join('\n');

  // Fragment 4 — Memory (recent plays + session messages)
  const recentPlays = getRecentPlays(5);
  const messages = agentMode ? [] : getSessionMessages(20);
  const memory = [
    recentPlays.length
      ? `最近播放：\n${recentPlays.map(p => `- "${p.title}" — ${p.artist ?? '未知'}`).join('\n')}`
      : '',
    messages.length
      ? `对话记录：\n${messages.map(m => `${m.role}: ${m.content}`).join('\n')}`
      : '',
  ].filter(Boolean).join('\n\n') || '（暂无播放记录）';

  // Fragment 5 — Now playing + queue (active song context)
  const lastPlay = recentPlays[0];
  const nowPlaying = lastPlay
    ? `正在播放："${lastPlay.title}" — ${lastPlay.artist ?? '未知'}`
    : null;

  // Fragment 6 — Session context from DJ
  const sessionCtx = getSessionContext();

  // Fragment 7 — User Feedback (likes, dislikes, skips)
  const recentFeedback = getRecentFeedback(40);
  const artistFeedback = getArtistFeedback();
  const recentSkips = getRecentSkips(30);
  const lovedArtists = artistFeedback.filter(a => a.likes > 0 && a.dislikes === 0);
  const hatedArtists = artistFeedback.filter(a => a.dislikes > 0 && a.likes === 0);
  const lovedTracks = recentFeedback.filter(f => f.rating === 'like');
  const hatedTracks = recentFeedback.filter(f => f.rating === 'dislike');
  const feedbackParts = [];
  if (lovedArtists.length) feedbackParts.push(`Artists this user consistently loves (bias toward these):\n${lovedArtists.map(a => `- ${a.artist} (${a.likes} liked)`).join('\n')}`);
  if (hatedArtists.length) feedbackParts.push(`Artists to avoid entirely:\n${hatedArtists.map(a => `- ${a.artist} (${a.dislikes} disliked)`).join('\n')}`);
  if (lovedTracks.length) feedbackParts.push(`Individual tracks loved:\n${lovedTracks.map(f => `- "${f.title}" by ${f.artist}`).join('\n')}`);
  if (hatedTracks.length) feedbackParts.push(`Individual tracks to avoid:\n${hatedTracks.map(f => `- "${f.title}" by ${f.artist}`).join('\n')}`);
  if (recentSkips.length) feedbackParts.push(`Tracks the user skipped (did not want to hear) — avoid these AND songs with a similar sound/energy/genre:\n${recentSkips.map(s => `- "${s.title}" by ${s.artist} (skipped ${s.skip_count}×)`).join('\n')}`);
  const feedbackSummary = feedbackParts.length ? feedbackParts.join('\n\n') : '';

  // Fragment 8 — Temporal play profile
  const temporalProfile = getTemporalPlayProfile();

  const moodState = energyPref && energyPref !== 'auto'
    ? `## 当前情绪状态\n用户偏好：${energyPref}` : '';

  return [
    persona,
    taste ? `## 用户音乐口味\n${taste}` : '',
    routines ? `## 每日作息\n${routines}` : '',
    moodRules ? `## 情绪规则\n${moodRules}` : '',
    `## 当前环境\n${env}`,
    calendar ? `## 今日日程\n${calendar}` : '',
    sessionCtx ? `## 当前场景\n${sessionCtx}` : '',
    nowPlaying ? `## 正在播放\n${nowPlaying}` : '',
    memory !== '（暂无播放记录）' ? `## 播放记录\n${memory}` : '',
    feedbackSummary ? `## 用户反馈\n${feedbackSummary}` : '',
    temporalProfile ? `## 各时段听歌习惯\n${temporalProfile}` : '',
    moodState,
  ].filter(Boolean).join('\n\n---\n\n');
}

async function getFeishuCalendar() {
  try {
    const { getTodayEvents } = await import('./feishu.js');
    return await getTodayEvents();
  } catch {
    return null;
  }
}

function getSeason(date) {
  const m = date.getMonth() + 1;
  if (m >= 3 && m <= 5) return '春季';
  if (m >= 6 && m <= 8) return '夏季';
  if (m >= 9 && m <= 11) return '秋季';
  return '冬季';
}
