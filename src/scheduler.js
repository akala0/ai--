/**
 * Scheduler — simple cron-based DJ session triggers.
 *
 * Schedule:
 *   07:00 daily plan generation
 *   09:00 morning mood check-in
 *   13:00 midday refresh
 *   19:00 evening session
 *   00:00 auto-refill
 */

import schedule   from 'node-schedule';
import { handleInput } from './router.js';
import { savePlan, getPref } from './state.js';
import { sendWebhook } from './feishu.js';

const SIMPLE_SCHEDULE = [
  { name: 'daily-plan',    cron: '0 7 * * *',  description: 'Generate today\'s listening plan — set the tone for the day.' },
  { name: 'morning-check', cron: '0 9 * * *',  description: 'Morning mood check-in — adjust the vibe for the workday ahead.' },
  { name: 'midday-check',  cron: '0 13 * * *', description: 'Midday refresh — energy boost for the afternoon.' },
  { name: 'evening-check', cron: '0 19 * * *', description: 'Evening wind-down — transition to relaxation.' },
  { name: 'midnight-refill', cron: '0 0 * * *', description: 'Auto-refill — match the current time and recent listening history.' },
];

function _buildSessionPrompt(session) {
  const now     = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  const dayStr  = now.toLocaleDateString('en-US', { weekday: 'long' });
  return (
    `It's ${timeStr} on ${dayStr}. ` +
    `Session: ${session.description} ` +
    `Build a full session: 8-10 songs in play[].`
  );
}

let _jobs = [];

function _scheduleAll(sessions) {
  for (const job of _jobs) job.cancel();
  _jobs = [];
  for (const session of sessions) {
    const job = schedule.scheduleJob(session.cron, async () => {
      const sessionActive = parseInt(getPref('session.started_at', '0')) > 0;
      if (!sessionActive) {
        console.log(`[Scheduler] Skipping ${session.name} — no active session`);
        return;
      }
      console.log(`[Scheduler] Triggering: ${session.name}`);
      try {
        const result = await handleInput(_buildSessionPrompt(session), session.name);
        if (result.djResponse?.play?.length) {
          const today = new Date().toISOString().slice(0, 10);
          savePlan(today, { session: session.name, tracks: result.djResponse.play, ts: Date.now() });
        }
        // Notify via Feishu webhook if configured
        if (result.djResponse) {
          await sendWebhook(`[Claudio] ${session.name}: ${result.djResponse.say?.slice(0, 200) ?? 'session complete'}`).catch(() => {});
        }
      } catch (err) {
        console.error(`[Scheduler:${session.name}] error:`, err.message);
      }
    });
    if (job) _jobs.push(job);
  }
}

export async function startScheduler() {
  _scheduleAll(SIMPLE_SCHEDULE);
  console.log(`[Scheduler] Started ${SIMPLE_SCHEDULE.length} sessions from hardcoded schedule`);
}

export function regenerateSchedule() {
  _scheduleAll(SIMPLE_SCHEDULE);
  return SIMPLE_SCHEDULE;
}

export function reloadSchedule() {
  _scheduleAll(SIMPLE_SCHEDULE);
  return SIMPLE_SCHEDULE;
}
