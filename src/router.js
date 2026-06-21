import { generate, getActiveAgentName, isAgentActive, cancelCurrentCall } from './ai/index.js';
import { buildSystemPrompt } from './context.js';
import { synthesize } from './tts.js';
import { addMessage, recordPlay, recordSkip, getPref, setPref, setSessionContext, setSessionStart, getRecentPlays, shouldUpdateTaste, markTasteUpdated } from './state.js';
import { broadcast } from './ws-broadcast.js';
import { resolveTracksOrdered } from '../music/resolver.js';
import { prewarmCache } from '../routes/stream-audio.js';

// Simple command patterns that don't need AI
const DIRECT_COMMANDS = [
  { pattern: /^(next|skip)$/i, action: 'next' },
  { pattern: /^(pause|stop)$/i, action: 'pause' },
  { pattern: /^(resume|play)$/i, action: 'resume' },
];

let aiCallInFlight = false;
let aiCallGeneration = 0;
let currentTriggerType = null;

export async function handleInput(input, triggerType = 'user-chat') {
  const trimmed = input.trim();

  // Direct command — no AI needed
  for (const cmd of DIRECT_COMMANDS) {
    if (cmd.pattern.test(trimmed)) {
      if (cmd.action === 'next') {
        const [current] = getRecentPlays(1);
        if (current) {
          try { recordSkip({ title: current.title, artist: current.artist ?? '' }); } catch {}
        }
      }
      broadcast('command', { action: cmd.action });
      return { action: cmd.action, say: null };
    }
  }

  if (aiCallInFlight) {
    if (triggerType === 'user-chat' && currentTriggerType !== 'user-chat') {
      console.log(`[Router:user-chat] preempting in-flight ${currentTriggerType} call`);
      cancelCurrentCall();
      let waited = 0;
      while (aiCallInFlight && waited < 3000) {
        await new Promise(r => setTimeout(r, 50));
        waited += 50;
      }
      if (aiCallInFlight) {
        console.log('[Router:user-chat] preempt timeout — returning busy');
        return { error: 'AI call in progress' };
      }
    } else {
      console.log(`[Router:${triggerType}] skipping — AI call already in flight`);
      return { error: 'AI call in progress' };
    }
  }

  const myGeneration = ++aiCallGeneration;
  aiCallInFlight = true;
  currentTriggerType = triggerType;

  try {
    const t0 = Date.now();
    const ts = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;

    // Session lifecycle
    const SESSION_EXPIRY = 3 * 3600;
    const nowSec = Math.floor(Date.now() / 1000);
    const startedAt = parseInt(getPref('session.started_at', '0')) || 0;
    const lastActivity = parseInt(getPref('session.last_activity', '0')) || 0;
    const sessionExpired = startedAt > 0 && lastActivity > 0 && (nowSec - lastActivity) > SESSION_EXPIRY;
    if (sessionExpired) {
      setSessionStart();
      console.log('[Router] Session expired — resetting');
    }
    setPref('session.last_activity', String(nowSec));

    // Store user message if agent is not managing memory itself
    const agentActive = isAgentActive();
    if (!agentActive) addMessage('user', trimmed);

    // Resolve the active song for similarity requests
    const recentPlays = getRecentPlays(1);
    const activeSong = recentPlays[0] ? {
      title:  recentPlays[0].resolvedTitle  ?? recentPlays[0].resolved_title  ?? recentPlays[0].title  ?? '',
      artist: recentPlays[0].resolvedArtist ?? recentPlays[0].resolved_artist ?? recentPlays[0].artist ?? '',
    } : null;

    const SIMILAR_RE = /\b(similar|like this|same vibe|more like|sounds like|songs like|something like|in the style of|inspired by|vibes? like|remind me of)\b/i;
    const isSimilar = triggerType === 'user-chat' && SIMILAR_RE.test(trimmed);

    let effectiveInput = trimmed;
    if (isSimilar && activeSong?.title) {
      effectiveInput = `${trimmed} [currently playing: "${activeSong.title}"${activeSong.artist ? ` by ${activeSong.artist}` : ''}]`;
    }

    // Build prompt and call AI
    const systemPrompt = await buildSystemPrompt(triggerType, { agentMode: agentActive });
    const agentName = getActiveAgentName();
    console.log(`[Router:${triggerType}] start → AI call (${agentName})`);

    let djResponse;
    try {
      djResponse = await generate(systemPrompt, effectiveInput);
      console.log(`[Router:${triggerType}] ${ts()} AI done — tracks=${djResponse.play?.length ?? 0}  say="${djResponse.say?.slice(0, 100)}"`);
    } catch (err) {
      console.error(`[Router:${triggerType}] ${ts()} AI error:`, err.message);
      return { error: err.message };
    }

    // Persist session context if the AI captured new info
    if (djResponse.sessionContext) {
      setSessionContext(djResponse.sessionContext);
      broadcast('session-context', { context: djResponse.sessionContext });
    }

    const hasTracks = djResponse.play?.length > 0;
    const chatSpeakOn = getPref('tts.chatSpeak', '1') !== '0';
    const isAutoRefill = triggerType === 'auto-refill';
    const shouldSynthesize = !!djResponse.say && (hasTracks || chatSpeakOn) && !isAutoRefill;

    // Resolve tracks + TTS in parallel
    console.log(`[Router:${triggerType}] ${ts()} resolving tracks + TTS in parallel`);
    const [resolveResult, ttsResult] = await Promise.allSettled([
      hasTracks ? resolveTracksOrdered(djResponse.play) : Promise.resolve([]),
      shouldSynthesize ? synthesize(djResponse.say) : Promise.resolve(null),
    ]);

    // Process resolved tracks
    let resolvedTracks = [];
    if (resolveResult.status === 'fulfilled') {
      resolvedTracks = resolveResult.value;
      console.log(`[Router:${triggerType}] ${ts()} resolve done — ${resolvedTracks.length}/${djResponse.play?.length ?? 0} tracks`);
      // Prewarm stream URLs for the first few tracks
      const neteaseIds = resolvedTracks.map(t => t.neteaseId).filter(Boolean);
      prewarmCache(neteaseIds);
    } else {
      console.warn(`[Router:${triggerType}] ${ts()} resolve failed:`, resolveResult.reason?.message);
    }

    // Record plays in state
    for (const t of resolvedTracks) {
      try {
        recordPlay({
          trackId: t.neteaseId ?? null,
          source: 'netease',
          title: t.resolvedTitle ?? t.title,
          artist: t.resolvedArtist ?? t.artist ?? '',
        });
      } catch { /* non-critical */ }
    }

    // The first playable track
    const firstTrack = resolvedTracks.find(t => t.streamUrl) ?? resolvedTracks[0] ?? null;

    // TTS result
    let ttsUrl = null;
    let finalSay = djResponse.say;
    if (ttsResult.status === 'fulfilled' && ttsResult.value) {
      ttsUrl = ttsResult.value.url;
      console.log(`[Router:${triggerType}] ${ts()} TTS done → ${ttsUrl}`);
    } else if (ttsResult.status === 'rejected') {
      console.error(`[Router:${triggerType}] ${ts()} TTS error:`, ttsResult.reason?.message);
    }

    // Store assistant message if not in agent mode
    if (!agentActive) {
      addMessage('assistant', finalSay);
      if (resolvedTracks.length > 0 && triggerType === 'user-chat') {
        const lines = resolvedTracks.slice(0, 20)
          .map((t, i) => `${i + 1}. "${t.resolvedTitle ?? t.title}"${t.resolvedArtist ?? t.artist ? ` by ${t.resolvedArtist ?? t.artist}` : ''}`)
          .join('\n');
        addMessage('assistant', `[Queued playlist:\n${lines}]`);
      }
    }

    const intent = (triggerType === 'user-chat' && hasTracks) ? 'now' : 'end';

    console.log(`[Router:${triggerType}] ${ts()} broadcasting — firstTrack="${firstTrack?.resolvedTitle ?? firstTrack?.title ?? 'none'}"`);

    broadcast('dj-response', {
      agent: agentName,
      say: finalSay,
      ttsUrl,
      play: resolvedTracks.length ? resolvedTracks : djResponse.play,
      firstTrack,
      reason: djResponse.reason,
      segue: djResponse.segue,
      playIntent: intent,
      trigger: triggerType,
    });

    // Check if taste profile should be auto-updated
    if (shouldUpdateTaste()) {
      markTasteUpdated();
      console.log(`[Router:${triggerType}] triggering taste update...`);
      import('../scripts/update-taste.js').then(m => m.default?.()).catch(err =>
        console.error('[Router] taste update error:', err.message)
      );
    }

    return { djResponse, resolvedTracks, ttsUrl, agent: agentName };

  } finally {
    if (aiCallGeneration === myGeneration) {
      aiCallInFlight = false;
      currentTriggerType = null;
    }
  }
}
