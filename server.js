import { config as dotenvConfig } from 'dotenv';
import express from 'express';
import expressWs from 'express-ws';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { ensureUserDir, seedUserDirFromBundle } from './src/paths.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env using an absolute path so it works whether cwd is '/', the home
// directory, or anywhere else (as happens when launched from Finder/Electron).
const result = dotenvConfig({ path: path.join(__dirname, '.env'), override: true });
if (result.error) {
  console.warn('[Server] .env not found at', path.join(__dirname, '.env'), '— using existing process.env');
} else {
  console.log('[Server] .env loaded from', path.join(__dirname, '.env'));
}

// Ensure required dirs exist before any module touches them.
const DATA_DIR = process.env.SEENS_DATA_DIR ?? path.join(__dirname, 'data');
const TTS_DIR  = process.env.SEENS_DATA_DIR ? path.join(process.env.SEENS_DATA_DIR, 'tts-cache') : path.join(__dirname, 'tts-cache');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(TTS_DIR,  { recursive: true });
seedUserDirFromBundle();
ensureUserDir();

const app = express();
expressWs(app);

app.use(express.json());
app.use(express.urlencoded({ extended: false }));

// CORS for local PWA dev
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

// ─── Static files ─────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public'), { index: false }));
app.use('/tts', express.static(TTS_DIR));

// ─── Routes ───────────────────────────────────────────────────────────────────
const { default: streamAudioRoute } = await import('./routes/stream-audio.js');
const { default: chatRoute }       = await import('./routes/chat.js');
const { default: nowRoute }        = await import('./routes/now.js');
const { default: nextRoute }       = await import('./routes/next.js');
const { default: tasteRoute }      = await import('./routes/taste.js');
const { default: planRoute }       = await import('./routes/plan.js');
const { default: settingsRoute }   = await import('./routes/settings.js');
const { default: transitionRoute } = await import('./routes/transition.js');
const { default: upnpRoute }       = await import('./routes/upnp.js');
const { default: feedbackRoute }   = await import('./routes/feedback.js');
const streamHandler                = (await import('./routes/stream.js')).default;

app.use('/api/stream',    streamAudioRoute);
app.use('/api/chat',      chatRoute);
app.use('/api/now',       nowRoute);
app.use('/api/next',      nextRoute);
app.use('/api/taste',     tasteRoute);
app.use('/api/plan',      planRoute);
app.use('/api/settings',  settingsRoute);
app.use('/api/transition', transitionRoute);
app.use('/api/upnp',      upnpRoute);
app.use('/api/feedback',  feedbackRoute);
app.ws('/stream',         streamHandler);

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/api/ready', (req, res) => {
  res.json({ app: 'claudio', ready: true });
});

// ─── SPA fallback ─────────────────────────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'widget.html'));
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT ?? '8080');
const HOST = process.env.HOST ?? '0.0.0.0';
globalThis.SEENS_SERVER_READY = new Promise((resolve, reject) => {
  const server = app.listen(PORT, HOST, () => {
    const address = server.address();
    const actualPort = typeof address === 'object' && address ? address.port : PORT;
    globalThis.SEENS_SERVER_PORT = actualPort;
    process.env.PORT = String(actualPort);
    console.log(`\nClaudio running at http://localhost:${actualPort}\n`);

    // Start the long-running AI agent subprocess
    import('./src/ai/AgentClient.js').then(({ agent }) => {
      agent.start().catch(err => console.error('[Server] AI agent failed to start:', err.message));
    });

    // Reset session state on startup
    import('./src/state.js').then(({ clearSession }) => {
      clearSession();
      console.log('[Server] Session reset on startup');
    });

    // Start scheduler
    import('./src/scheduler.js').then(({ startScheduler }) => startScheduler());

    // TTS cache pruning once a day
    import('./src/tts.js').then(({ pruneCache }) => {
      pruneCache();
      setInterval(pruneCache, 24 * 60 * 60 * 1000);
    });

    // Hot-reload .env
    try {
      fs.watch(path.join(__dirname, '.env'), () => {
        const r = dotenvConfig({ path: path.join(__dirname, '.env'), override: true });
        if (!r.error) console.log('[Server] .env reloaded');
      });
    } catch { /* file may not exist yet */ }

    resolve(actualPort);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && process.versions.electron) {
      globalThis.SEENS_SERVER_PORT = PORT;
      process.env.PORT = String(PORT);
      console.warn(`[Server] Port ${PORT} already in use — reusing existing local server`);
      resolve(PORT);
      return;
    }
    console.error('[Server] listen failed:', err);
    reject(err);
  });
});

process.on('SIGINT', () => { console.log('\n[Server] Shutting down'); process.exit(0); });
process.on('SIGTERM', () => { console.log('\n[Server] Shutting down'); process.exit(0); });
