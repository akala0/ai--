/**
 * Feishu (Lark) API client.
 *
 * Provides calendar events for AI context and webhook notifications for
 * scheduled session summaries.
 *
 * Configure in .env:
 *   FEISHU_APP_ID      — from Feishu Open Platform
 *   FEISHU_APP_SECRET  — from Feishu Open Platform
 *   FEISHU_WEBHOOK_URL — incoming webhook URL (optional, for notifications)
 */

const APP_ID     = process.env.FEISHU_APP_ID;
const APP_SECRET = process.env.FEISHU_APP_SECRET;
const WEBHOOK_URL = process.env.FEISHU_WEBHOOK_URL;

let tenantToken = null;
let tokenExpiry = 0;

async function getTenantToken() {
  if (tenantToken && Date.now() < tokenExpiry) return tenantToken;
  if (!APP_ID || !APP_SECRET) return null;
  const res = await fetch(
    'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: APP_ID, app_secret: APP_SECRET }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  tenantToken = data.tenant_access_token;
  // 5-minute buffer before expiry
  tokenExpiry = Date.now() + (data.expire - 300) * 1000;
  return tenantToken;
}

/**
 * Get today's calendar events as a human-readable string for the AI prompt.
 * Returns null if not configured or on error.
 */
export async function getTodayEvents() {
  try {
    const token = await getTenantToken();
    if (!token) return null;

    const res = await fetch(
      'https://open.feishu.cn/open-apis/calendar/v4/calendars/primary/events',
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const items = data?.data?.items ?? [];
    if (!items.length) return null;

    const lines = items.map(e => {
      const summary = e.summary ?? '(untitled)';
      const start = e.start_time?.date_time ?? e.start_time?.date ?? '';
      return `  ${summary} at ${start}`;
    });
    return `Feishu Calendar — Today:\n${lines.join('\n')}`;
  } catch {
    return null;
  }
}

/**
 * Send a message to the configured Feishu webhook.
 * No-op if FEISHU_WEBHOOK_URL is not set.
 */
export async function sendWebhook(message) {
  if (!WEBHOOK_URL) return;
  try {
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text } }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    console.warn('[Feishu] webhook failed:', err.message);
  }
}
