/** Signaling only: pairs two peers and relays SDP/ICE. File bytes never pass through here. */
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

type Role = 'sender' | 'receiver';
interface Room { sender?: WebSocket; receiver?: WebSocket; createdAt: number }
interface Peer extends WebSocket { isAlive: boolean; roomId?: string; role?: Role }

const PORT = Number(process.env.PORT) || 8080;
/** Comma-separated list, e.g. "https://myapp.vercel.app". Empty = allow any origin. */
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
const ROOM_ID = /^[A-HJ-NP-Z2-9]{6}$/;
const UNPAIRED_TTL = 10 * 60 * 1000;
const rooms = new Map<string, Room>();

const http = createServer((req, res) => {
  const ok = req.url === '/health' || req.url === '/';
  res.writeHead(ok ? 200 : 404, { 'content-type': 'text/plain' });
  res.end(ok ? 'ok' : 'not found');
});

const wss = new WebSocketServer({
  server: http,
  maxPayload: 64 * 1024,
  verifyClient: ({ origin }: { origin?: string }) =>
    ALLOWED.length === 0 || (!!origin && ALLOWED.includes(origin)),
});

const send = (ws: WebSocket | undefined, msg: object) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

function fail(ws: Peer, code: 'full' | 'invalid' | 'expired', message: string) {
  send(ws, { type: 'error', code, message });
  ws.close(1008, code);
}

function join(ws: Peer, roomId: unknown, role: unknown) {
  if (ws.roomId || typeof roomId !== 'string' || !ROOM_ID.test(roomId) ||
      (role !== 'sender' && role !== 'receiver')) {
    return fail(ws, 'invalid', 'Invalid join request.');
  }
  let room = rooms.get(roomId);
  if (!room) {
    if (role === 'receiver') return fail(ws, 'expired', 'Code not found. Ask the sender for a new one.');
    room = { createdAt: Date.now() };
    rooms.set(roomId, room);
  }
  if (room[role]) return fail(ws, 'full', 'This room already has two devices.');
  room[role] = ws;
  ws.roomId = roomId;
  ws.role = role;
  send(ws, { type: 'joined' });
  if (room.sender && room.receiver) send(room.sender, { type: 'peer-joined' });
}

function leave(ws: Peer) {
  const { roomId, role } = ws;
  if (!roomId || !role) return;
  const room = rooms.get(roomId);
  if (!room || room[role] !== ws) return;
  delete room[role];
  send(role === 'sender' ? room.receiver : room.sender, { type: 'peer-disconnected' });
  if (!room.sender && !room.receiver) rooms.delete(roomId);
}

function onMessage(ws: Peer, raw: RawData) {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(raw.toString());
    if (!msg || typeof msg !== 'object') throw new Error();
  } catch {
    return fail(ws, 'invalid', 'Malformed message.');
  }
  if (msg.type === 'join') return join(ws, msg.roomId, msg.role);

  const room = ws.roomId ? rooms.get(ws.roomId) : undefined;
  if (!room) return fail(ws, 'expired', 'Session expired.');
  const other = ws.role === 'sender' ? room.receiver : room.sender;
  if (msg.type === 'offer' && ws.role === 'sender') send(other, { type: 'offer', sdp: msg.sdp });
  else if (msg.type === 'answer' && ws.role === 'receiver') send(other, { type: 'answer', sdp: msg.sdp });
  else if (msg.type === 'ice-candidate') send(other, { type: 'ice-candidate', candidate: msg.candidate });
}

wss.on('connection', (socket) => {
  const ws = socket as Peer;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => onMessage(ws, raw));
  ws.on('close', () => leave(ws));
  ws.on('error', () => ws.terminate());
});

const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    const ws = socket as Peer;
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  for (const room of rooms.values()) {
    if (room.sender && room.receiver) continue;
    if (Date.now() - room.createdAt > UNPAIRED_TTL) {
      const lonely = (room.sender ?? room.receiver) as Peer | undefined;
      if (lonely) fail(lonely, 'expired', 'Code expired. Create a new one.');
    }
  }
}, 30_000);

wss.on('close', () => clearInterval(heartbeat));
http.listen(PORT, '0.0.0.0', () => console.log(`Signaling server listening on :${PORT}`));
