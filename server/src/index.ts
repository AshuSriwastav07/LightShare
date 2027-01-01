/** Signaling + optional local-only LAN fast-lane (automatically OFF in production/Render). */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { WebSocketServer, WebSocket, type RawData } from 'ws';

type Role = 'sender' | 'receiver';
interface LocalFileMeta { index: number; name: string; size: number; mimeType: string }
interface PendingTransfer {
  meta?: LocalFileMeta;
  req?: IncomingMessage;
  res?: ServerResponse;
  piping?: boolean;
}
interface Room {
  sender?: WebSocket;
  receiver?: WebSocket;
  createdAt: number;
  files?: LocalFileMeta[];
  transfers: Map<number, PendingTransfer>;
}
interface Peer extends WebSocket { isAlive: boolean; roomId?: string; role?: Role }

const PORT = Number(process.env.PORT) || 8080;
/** Comma-separated list, e.g. "https://myapp.vercel.app". Empty = allow any origin. */
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
/** Enabled only for local development so cloud deployments never relay file bytes. */
const ENABLE_LOCAL_TRANSFER =
  process.env.ENABLE_LOCAL_TRANSFER === '1' ||
  (process.env.NODE_ENV !== 'production' && !process.env.RENDER && !process.env.PORT);

const ROOM_ID = /^[A-HJ-NP-Z2-9]{6}$/;
const TRANSFER_RE = /^\/transfer\/([A-HJ-NP-Z2-9]{6})\/file\/(\d+)$/;
const UNPAIRED_TTL = 10 * 60 * 1000;
const rooms = new Map<string, Room>();

const send = (ws: WebSocket | undefined, msg: object) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

function broadcast(room: Room, msg: object) {
  send(room.sender, msg);
  send(room.receiver, msg);
}

function getTransfer(room: Room, index: number): PendingTransfer {
  let entry = room.transfers.get(index);
  if (!entry) {
    entry = {};
    room.transfers.set(index, entry);
  }
  return entry;
}

function cleanupRoomTransfers(room: Room) {
  for (const t of room.transfers.values()) {
    try { t.req?.destroy(); } catch { /* ignore */ }
    try { if (t.res && !t.res.writableEnded) t.res.end(); } catch { /* ignore */ }
  }
  room.transfers.clear();
}

function contentDisposition(name: string) {
  const ascii = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function tryStartPipe(roomId: string, room: Room, index: number, entry: PendingTransfer) {
  if (entry.piping || !entry.req || !entry.res) return;
  entry.piping = true;

  const { req, res } = entry;
  const meta = entry.meta ?? room.files?.find((f) => f.index === index);
  const name = meta?.name || decodeURIComponent(String(req.headers['x-file-name'] || `file-${index}`));
  const size = meta?.size ?? (Number(req.headers['x-file-size'] || req.headers['content-length']) || 0);
  const mimeType = meta?.mimeType || 'application/octet-stream';

  res.writeHead(200, {
    'content-type': mimeType,
    ...(size > 0 ? { 'content-length': String(size) } : {}),
    'content-disposition': contentDisposition(name),
    'cache-control': 'no-store',
  });
  res.flushHeaders();
  console.log(`[local] pipe start room=${roomId} file=${index} name="${name}" size=${size}`);

  const hash = createHash('sha256');
  let transferred = 0;
  let lastEmit = 0;
  let failed = false;

  const failPipe = (reason: string) => {
    if (failed) return;
    failed = true;
    console.log(`[local] pipe fail room=${roomId} file=${index} reason="${reason}" bytes=${transferred}`);
    room.transfers.delete(index);
    try { req.destroy(); } catch { /* ignore */ }
    try { if (!res.writableEnded) res.destroy(); } catch { /* ignore */ }
    broadcast(room, { type: 'local-error', message: reason });
  };

  req.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    transferred += chunk.length;
    const now = Date.now();
    if (now - lastEmit >= 200) {
      lastEmit = now;
      broadcast(room, { type: 'local-progress', index, bytes: transferred });
    }
  });

  req.on('error', () => failPipe('Upload stream interrupted.'));
  res.on('error', () => failPipe('Download stream interrupted.'));
  res.on('close', () => {
    if (!res.writableEnded && !failed) failPipe('Receiver closed the download early.');
  });

  req.on('end', () => {
    if (failed) return;
    const sha256 = hash.digest('hex');
    const done = () => {
      if (failed) return;
      console.log(`[local] pipe done room=${roomId} file=${index} bytes=${transferred} sha256=${sha256.slice(0, 12)}`);
      broadcast(room, { type: 'local-progress', index, bytes: transferred });
      broadcast(room, { type: 'local-file-done', index, bytes: transferred, sha256 });
      if (rooms.get(roomId)?.transfers.get(index) === entry) {
        room.transfers.delete(index);
      }
    };
    if (res.writableEnded) done();
    else res.once('finish', done);
  });

  req.pipe(res);
}

function handleLocalTransfer(req: IncomingMessage, res: ServerResponse): boolean {
  const urlPath = (req.url ?? '').split('?')[0];
  if (urlPath === '/transfer/enabled') {
    res.writeHead(ENABLE_LOCAL_TRANSFER ? 200 : 404, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
    res.end(ENABLE_LOCAL_TRANSFER ? 'local' : 'disabled');
    return true;
  }

  const match = urlPath.match(TRANSFER_RE);
  if (!match) return false;
  if (!ENABLE_LOCAL_TRANSFER) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('disabled');
    return true;
  }

  const roomId = match[1];
  const index = Number(match[2]);
  const room = rooms.get(roomId);
  if (!room || !room.sender || !room.receiver) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('room not ready');
    return true;
  }

  const entry = getTransfer(room, index);

  if (req.method === 'POST') {
    console.log(`[local] POST room=${roomId} file=${index} len=${req.headers['content-length'] ?? '?'}`);
    entry.req = req;
    const finishUpload = () => {
      if (!res.headersSent) {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: true }));
      }
    };
    req.once('end', finishUpload);
    req.once('aborted', () => {
      if (!entry.piping) room.transfers.delete(index);
    });
    tryStartPipe(roomId, room, index, entry);
    return true;
  }

  if (req.method === 'GET') {
    console.log(`[local] GET  room=${roomId} file=${index}`);
    entry.res = res;
    res.once('close', () => {
      if (!entry.piping && entry.res === res) entry.res = undefined;
    });
    tryStartPipe(roomId, room, index, entry);
    return true;
  }

  res.writeHead(405, { 'content-type': 'text/plain' });
  res.end('method not allowed');
  return true;
}

const http = createServer((req, res) => {
  if (handleLocalTransfer(req, res)) return;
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
    room = { createdAt: Date.now(), transfers: new Map() };
    rooms.set(roomId, room);
  }
  if (room[role]) return fail(ws, 'full', 'This room already has two devices.');
  room[role] = ws;
  ws.roomId = roomId;
  ws.role = role;
  send(ws, { type: 'joined', localTransfer: ENABLE_LOCAL_TRANSFER });
  if (room.sender && room.receiver) send(room.sender, { type: 'peer-joined', localTransfer: ENABLE_LOCAL_TRANSFER });
}

function leave(ws: Peer) {
  const { roomId, role } = ws;
  if (!roomId || !role) return;
  const room = rooms.get(roomId);
  if (!room || room[role] !== ws) return;
  delete room[role];
  cleanupRoomTransfers(room);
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
  else if (ENABLE_LOCAL_TRANSFER && msg.type === 'local-manifest' && ws.role === 'sender') {
    const files = Array.isArray(msg.files) ? (msg.files as LocalFileMeta[]) : [];
    room.files = files;
    for (const f of files) getTransfer(room, f.index).meta = f;
    send(other, { type: 'local-manifest', files });
  } else if (ENABLE_LOCAL_TRANSFER && msg.type === 'local-ready' && ws.role === 'receiver') {
    send(other, { type: 'local-ready', index: msg.index });
  }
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

http.requestTimeout = 0;
http.headersTimeout = 60_000;
wss.on('close', () => clearInterval(heartbeat));
http.listen(PORT, '0.0.0.0', () =>
  console.log(`Signaling server listening on :${PORT} (local fast-lane: ${ENABLE_LOCAL_TRANSFER ? 'ON' : 'OFF'})`),
);
