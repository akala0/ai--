export class RadioSettings {
  constructor(container) {
    this.container = container;
    this.render();
    this.load();
  }

  render() {
    this.container.innerHTML = `
      <!-- AI Agent switcher -->
      <div class="card">
        <div class="label">AI Agent</div>
        <p style="color:var(--text-dim);font-size:12px;margin-bottom:12px">
          Both run as local CLI subprocesses — no API billing. Uses your Claude Code (Max/Pro) and Codex (ChatGPT Plus) subscriptions.
        </p>
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <button class="agent-btn" data-agent="claude" style="flex:1">
            <span class="badge badge-claude">Claude Code</span>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">claude -p · Max subscription</div>
          </button>
          <button class="agent-btn" data-agent="codex" style="flex:1">
            <span class="badge badge-codex">Codex CLI</span>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">codex exec · ChatGPT Plus</div>
          </button>
        </div>
        <div id="agent-status" style="font-size:11px;color:var(--text-muted)">Loading...</div>
      </div>

      <!-- TTS Voice -->
      <div class="card">
        <div class="label">DJ Voice (macOS TTS)</div>
        <select id="voice-select" style="margin-bottom:8px">
          <option value="Samantha">Samantha (default)</option>
          <option value="Alex">Alex</option>
          <option value="Karen">Karen</option>
          <option value="Daniel">Daniel (UK)</option>
          <option value="Moira">Moira (Irish)</option>
          <option value="Tessa">Tessa (South African)</option>
          <option value="Rishi">Rishi (Indian)</option>
          <option value="Fiona">Fiona (Scottish)</option>
        </select>
        <button class="ghost" id="btn-test-voice">Test Voice</button>
      </div>

      <!-- Music Service -->
      <div class="card">
        <div class="label">Music Service</div>
        <p style="color:var(--text-dim);font-size:12px;margin-bottom:10px">
          Netease Cloud Music — configure NETEASE_API_BASE in .env
        </p>
      </div>

      <!-- Mood -->
      <div class="card">
        <div class="label">Energy / Mood Override</div>
        <select id="energy-select">
          <option value="auto">Auto (time-based)</option>
          <option value="high">High energy</option>
          <option value="medium">Medium</option>
          <option value="low">Chill / low</option>
          <option value="focus">Focus (instrumental)</option>
        </select>
      </div>

      <!-- API Keys -->
      <div class="card">
        <div class="label">API Keys</div>
        <p style="color:var(--text-dim);font-size:12px;margin-bottom:14px">
          Saved to .env and applied immediately — no restart needed. Leave a field blank to keep the existing value.
        </p>

        <div style="font-size:11px;color:var(--text-muted);margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px">Text-to-Speech</div>
        <select id="key-TTS_PROVIDER" style="margin-bottom:8px">
          <option value="say">macOS say (free, built-in)</option>
          <option value="fish">Fish Audio</option>
          <option value="elevenlabs">ElevenLabs (realistic, free tier)</option>
          <option value="openai">OpenAI TTS</option>
        </select>
        <input type="password" id="key-FISH_AUDIO_API_KEY" placeholder="Fish Audio API key" autocomplete="off" style="margin-bottom:6px;width:100%;box-sizing:border-box">
        <input type="password" id="key-ELEVENLABS_API_KEY" placeholder="ElevenLabs API key" autocomplete="off" style="margin-bottom:6px;width:100%;box-sizing:border-box">
        <input type="text" id="key-ELEVENLABS_VOICE_ID" placeholder="ElevenLabs Voice ID" autocomplete="off" style="margin-bottom:8px;width:100%;box-sizing:border-box">
        <input type="password" id="key-OPENAI_API_KEY" placeholder="OpenAI API key (for TTS)" autocomplete="off" style="margin-bottom:14px;width:100%;box-sizing:border-box">

        <button class="primary" id="btn-save-api-keys">Save API Keys</button>
        <div id="api-keys-status" style="margin-top:8px;font-size:11px;color:var(--text-muted)"></div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    // Agent switcher
    this.container.querySelectorAll('.agent-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchAgent(btn.dataset.agent));
    });

    // Voice
    document.getElementById('btn-test-voice').addEventListener('click', async () => {
      const voice = document.getElementById('voice-select').value;
      await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `Test voice: say "Hello, I am ${voice}, your personal radio DJ." using voice ${voice}` }),
      });
    });

    document.getElementById('voice-select').addEventListener('change', (e) => {
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 'tts.voice': e.target.value }),
      });
    });

    // Energy
    document.getElementById('energy-select').addEventListener('change', (e) => {
      fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 'mood.energy': e.target.value }),
      });
    });

    // API Keys
    document.getElementById('btn-save-api-keys').addEventListener('click', async () => {
      const status = document.getElementById('api-keys-status');
      const keyIds = [
        'TTS_PROVIDER', 'FISH_AUDIO_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID',
        'OPENAI_API_KEY',
      ];
      const payload = {};
      const providerEl = document.getElementById('key-TTS_PROVIDER');
      if (providerEl) payload['TTS_PROVIDER'] = providerEl.value;
      for (const key of keyIds.filter(k => k !== 'TTS_PROVIDER')) {
        const el = document.getElementById(`key-${key}`);
        if (el && el.value.trim()) payload[key] = el.value.trim();
      }
      try {
        const res = await fetch('/api/settings/env-keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        status.textContent = data.updated?.length
          ? `Saved: ${data.updated.join(', ')}`
          : 'No changes (fields were empty)';
        for (const key of keyIds.filter(k => k !== 'TTS_PROVIDER')) {
          const el = document.getElementById(`key-${key}`);
          if (el) el.value = '';
        }
        await this.loadApiKeyStatus();
      } catch (err) {
        status.textContent = `Error: ${err.message}`;
      }
    });
  }

  async switchAgent(agent) {
    const status = document.getElementById('agent-status');
    status.textContent = `Switching to ${agent}...`;
    try {
      const res = await fetch('/api/settings/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agent }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      this.setActiveAgent(agent);
      status.textContent = `Active: ${agent}`;
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
    }
  }

  setActiveAgent(agent) {
    this.container.querySelectorAll('.agent-btn').forEach(btn => {
      btn.style.background = btn.dataset.agent === agent ? 'var(--surface2)' : '';
      btn.style.border = btn.dataset.agent === agent ? '1px solid var(--accent)' : '';
    });
  }

  async load() {
    try {
      const res = await fetch('/api/settings');
      const s = await res.json();
      document.getElementById('agent-status').textContent = `Active: ${s.agent}`;
      this.setActiveAgent(s.agent);
      const vs = document.getElementById('voice-select');
      if (vs) { for (const opt of vs.options) { if (opt.value === s.voice) opt.selected = true; } }
      const es = document.getElementById('energy-select');
      if (es) { for (const opt of es.options) { if (opt.value === s.energy) opt.selected = true; } }
    } catch { /* server not ready */ }
    await this.loadApiKeyStatus();
  }

  async loadApiKeyStatus() {
    try {
      const res = await fetch('/api/settings/env-keys');
      const keys = await res.json();

      const providerEl = document.getElementById('key-TTS_PROVIDER');
      if (providerEl && keys['TTS_PROVIDER']) {
        for (const opt of providerEl.options) {
          if (opt.value === keys['TTS_PROVIDER']) opt.selected = true;
        }
      }

      const placeholders = {
        'FISH_AUDIO_API_KEY':    ['Fish Audio API key', 'Fish Audio API key (currently set — enter new value to change)'],
        'ELEVENLABS_API_KEY':    ['ElevenLabs API key', 'ElevenLabs API key (currently set — enter new value to change)'],
        'ELEVENLABS_VOICE_ID':   ['ElevenLabs Voice ID', 'ElevenLabs Voice ID (currently set)'],
        'OPENAI_API_KEY':        ['OpenAI API key (for TTS)', 'OpenAI API key (currently set — enter new value to change)'],
      };
      for (const [key, [empty, filled]] of Object.entries(placeholders)) {
        const el = document.getElementById(`key-${key}`);
        if (el) el.placeholder = keys[key] ? filled : empty;
      }
    } catch { /* server not ready */ }
  }
}
