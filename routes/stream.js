import { register } from '../src/ws-broadcast.js';

export default function streamHandler(ws) {
  register(ws);
  ws.send(JSON.stringify({ type: 'connected', ts: Date.now() }));
}
