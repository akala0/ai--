/**
 * TTS synthesis — Edge TTS + Fish Audio (optional) + macOS say (fallback).
 *
 * Priority: edge > fish > elevenlabs > openai > say
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { getPref } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = process.env.SEENS_DATA_DIR
  ? path.join(process.env.SEENS_DATA_DIR, 'tts-cache')
  : path.join(__dirname, '../tts-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

export async function synthesize(text) {
  const provider  = getPref('tts.provider', process.env.TTS_PROVIDER ?? 'say');
  const voicePref = getPref('tts.voice', '').trim();
  const cacheKey = `${provider}::${voicePref}::${text}`;
  const hash = createHash('sha256').update(cacheKey).digest('hex').slice(0, 16);
  const mp3Path = path.join(CACHE_DIR, `${hash}.mp3`);

  if (fs.existsSync(mp3Path)) return { url: `/tts/${hash}.mp3` };

  switch (provider) {
    case 'edge':       await synthesizeEdge(text, mp3Path, voicePref);          break;
    case 'fish':       await synthesizeFishAudio(text, mp3Path, voicePref);     break;
    case 'elevenlabs': await synthesizeElevenLabs(text, mp3Path, voicePref);    break;
    case 'openai':     await synthesizeOpenAI(text, mp3Path, voicePref);        break;
    case 'say':
    default:           await synthesizeSay(text, mp3Path, voicePref);           break;
  }

  return { url: `/tts/${hash}.mp3` };
}

// ─── Edge TTS (free, neural) — via edge-tts Python package ───────────────────
async function synthesizeEdge(text, mp3Path, voicePref) {
  const voice = (voicePref && voicePref.trim()) || process.env.TTS_VOICE || 'zh-CN-XiaoxiaoNeural';
  await new Promise((resolve, reject) => {
    const proc = spawn('python3', [
      '-m', 'edge_tts',
      '-t', text,
      '-v', voice,
      '--write-media', mp3Path,
    ]);
    let stderr = '';
    proc.stderr.on('data', d => stderr += d);
    proc.on('close', c => {
      if (c === 0 && fs.existsSync(mp3Path)) {
        resolve();
      } else {
        reject(new Error(`edge-tts exited ${c}: ${stderr.slice(0, 200)}`));
      }
    });
    proc.on('error', reject);
  });
}

// ─── Fish Audio (optional) ────────────────────────────────────────────────────
async function synthesizeFishAudio(text, outPath, voicePref) {
  const apiKey = process.env.FISH_AUDIO_API_KEY;
  if (!apiKey) throw new Error('FISH_AUDIO_API_KEY not set');

  const res = await fetch('https://api.fish.audio/v1/tts', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text,
      voice: voicePref || 'default',
      format: 'mp3',
    }),
  });

  if (!res.ok) throw new Error(`Fish Audio TTS error ${res.status}: ${await res.text()}`);
  fs.writeFileSync(outPath, Buffer.from(await res.arrayBuffer()));
}

// ─── ElevenLabs ───────────────────────────────────────────────────────────────
async function synthesizeElevenLabs(text, outPath, voicePref) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY not set');

  const voiceId = (voicePref && voicePref.trim()) || process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', 'Accept': 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: 'eleven_turbo_v2_5',
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
    }),
  });

  if (!res.ok) throw new Error(`ElevenLabs TTS error ${res.status}: ${await res.text()}`);
  fs.writeFileSync(outPath, Buffer.from(await res.arrayBuffer()));
}

// ─── OpenAI TTS ───────────────────────────────────────────────────────────────
const VALID_OPENAI_VOICES = new Set(['alloy','ash','coral','echo','fable','nova','onyx','sage','shimmer']);

async function synthesizeOpenAI(text, outPath, voicePref) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY not set');

  const voice = (voicePref && VALID_OPENAI_VOICES.has(voicePref))
    ? voicePref : (process.env.OPENAI_TTS_VOICE ?? 'nova');

  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL ?? 'tts-1',
      input: text,
      voice,
      response_format: 'mp3',
    }),
  });

  if (!res.ok) throw new Error(`OpenAI TTS error ${res.status}: ${await res.text()}`);
  fs.writeFileSync(outPath, Buffer.from(await res.arrayBuffer()));
}

// ─── macOS say (always available) ─────────────────────────────────────────────
async function synthesizeSay(text, mp3Path, voicePref) {
  const voice = (voicePref && voicePref.trim()) || process.env.TTS_VOICE || 'Samantha';
  const aiffPath = mp3Path.replace('.mp3', '.aiff');

  await new Promise((resolve, reject) => {
    const proc = spawn('/usr/bin/say', ['-v', voice, '-o', aiffPath, text]);
    proc.on('close', c => c === 0 ? resolve() : reject(new Error(`say exited ${c}`)));
    proc.on('error', reject);
  });

  const ffmpegBin = process.env.FFMPEG_BIN ?? '/opt/homebrew/bin/ffmpeg';
  await new Promise((resolve, reject) => {
    const proc = spawn(ffmpegBin, ['-y', '-i', aiffPath, '-codec:a', 'libmp3lame', '-qscale:a', '4', mp3Path]);
    proc.on('close', c => c === 0 ? resolve() : reject(new Error(`ffmpeg exited ${c}`)));
    proc.on('error', reject);
  });

  fs.unlinkSync(aiffPath);
}

export function pruneCache(maxAgeHours = 48) {
  const cutoff = Date.now() - maxAgeHours * 3_600_000;
  for (const f of fs.readdirSync(CACHE_DIR)) {
    const full = path.join(CACHE_DIR, f);
    if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
  }
}
