export class RadioProfile {
  constructor(container) {
    this.container = container;
    this.render();
    this.load();
  }

  render() {
    this.container.innerHTML = `
      <div class="label">Your Taste Profile</div>

      <div class="card" id="taste-sources">
        <div class="label">Music Service</div>
        <div id="sources-list" style="display:flex;gap:8px;flex-wrap:wrap">
          <span style="color:var(--text-muted);font-size:12px">Loading...</span>
        </div>
      </div>

      <div class="card" id="taste-stats">
        <div class="label">Library Stats</div>
        <div id="stats-content" style="color:var(--text-muted);font-size:12px">—</div>
      </div>

      <div class="card">
        <div class="label">Taste Profile (raw — editable)</div>
        <pre id="taste-raw" style="font-size:11px;font-family:var(--mono);color:var(--text-dim);white-space:pre-wrap;max-height:300px;overflow-y:auto">Loading...</pre>
      </div>

      <div class="card">
        <div class="label">Recent History</div>
        <div id="history-list"></div>
      </div>
    `;
  }

  async load() {
    try {
      const res = await fetch('/api/taste');
      const { taste, playlists } = await res.json();

      document.getElementById('taste-raw').textContent = taste ?? '(No taste profile yet)';

      if (playlists?.length) {
        document.getElementById('sources-list').innerHTML =
          `<span class="badge" style="color:#c20c0c;border-color:#c20c0c44">netease (${playlists.length})</span>`;

        document.getElementById('stats-content').innerHTML = `
          ${playlists.length} unique tracks from Netease Cloud Music
        `;
      }
    } catch (err) {
      document.getElementById('taste-raw').textContent = 'Server not running or no data yet.';
    }
  }
}
