import { Progress } from './progress';
import { createSender } from './sender';
import { createReceiver } from './receiver';
import type { Control, Route, Snapshot } from './types';

const env = import.meta.env;

const iceServers: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ...(env.VITE_TURN_URL
    ? [{ urls: env.VITE_TURN_URL, username: env.VITE_TURN_USER, credential: env.VITE_TURN_PASS }]
    : []),
];

const signalingUrl = () =>
  env.VITE_SIGNALING_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

async function inspectRoute(pc: RTCPeerConnection): Promise<{ route?: Route; rttMs?: number; cands?: string }> {
  const stats = await pc.getStats();
  let pairId: string | undefined;
  stats.forEach((s) => { if (s.type === 'transport') pairId = s.selectedCandidatePairId; });
  let pair = pairId ? stats.get(pairId) : undefined;
  if (!pair) stats.forEach((s) => {
    if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s;
  });
  if (!pair) return {};
  const types = [stats.get(pair.localCandidateId), stats.get(pair.remoteCandidateId)]
    .map((c) => c?.candidateType);
  const route: Route = types.includes('relay')
    ? 'relay'
    // "prflx" is common on LANs, where browsers hide local IPs behind mDNS names.
    : types.every((t) => t === 'host' || t === 'prflx') ? 'local' : 'direct';
  const rttMs = typeof pair.currentRoundTripTime === 'number'
    ? Math.round(pair.currentRoundTripTime * 1000)
    : undefined;
  return { route, rttMs, cands: `${types[0] ?? '?'}->${types[1] ?? '?'}` };
}

export interface SessionOptions {
  role: 'sender' | 'receiver';
  roomId: string;
  files?: File[];
  onChange: (s: Snapshot) => void;
}

/** One pairing + transfer. Returns a function that tears everything down. */
export function startSession({ role, roomId, files = [], onChange }: SessionOptions) {
  const progress = new Progress(onChange);
  let closed = false;
  let pc: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let ws: WebSocket;
  let retries = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let logTimer: ReturnType<typeof setInterval> | undefined;
  let wakeLock: { release(): Promise<void> } | undefined;
  let candidates: RTCIceCandidateInit[] = [];
  let senderStats: (() => { sent: number; acked: number; buffered: number }) | undefined;
  let recvStats: (() => { received: number; acked: number; pendingBytes: number }) | undefined;
  let lastCands = '';
  let logStart = 0;
  const log: string[] = [
    `# role=${role} ua=${navigator.userAgent}`,
    't_s,mbps,sent,acked,buffered,recvPending,ice,cands,rttMs,vis',
  ];

  const logLine = async (note?: string) => {
    const t = logStart ? ((performance.now() - logStart) / 1000).toFixed(1) : '0.0';
    let rtt = progress.state.rttMs;
    if (pc && !closed) {
      const info = await inspectRoute(pc);
      if (info.cands) lastCands = info.cands;
      if (info.rttMs !== undefined) rtt = info.rttMs;
      if (info.route && !finished()) progress.emit({ route: info.route, rttMs: info.rttMs, log: [...log] });
    }
    const s = senderStats?.();
    const r = recvStats?.();
    const mbps = (progress.state.speed / 1048576).toFixed(2);
    const line = note
      ? `# t=${t}s ${note}`
      : `${t},${mbps},${s?.sent ?? 0},${s?.acked ?? r?.acked ?? 0},${s?.buffered ?? 0},${r?.pendingBytes ?? 0},${pc?.iceConnectionState ?? 'none'},${lastCands || '?'},${rtt ?? ''},${document.visibilityState}`;
    log.push(line);
    progress.emit({ log: [...log] });
  };

  const finished = () => progress.state.phase === 'completed' || progress.state.phase === 'error';

  function fail(error: string) {
    if (closed || finished()) return;
    log.push(`# error: ${error}`);
    progress.stop();
    progress.emit({ phase: 'error', error, log: [...log] });
    release();
  }

  const signal = (msg: object) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  function watch(dc: RTCDataChannel) {
    channel = dc;
    dc.binaryType = 'arraybuffer';
    dc.addEventListener('open', async () => {
      clearTimeout(timeout);
      logStart = performance.now();
      await logLine();
      logTimer = setInterval(() => {
        if (closed) return;
        if (finished()) {
          clearInterval(logTimer);
          void logLine(progress.state.phase === 'completed' ? 'completed' : undefined);
          return;
        }
        void logLine();
      }, 1000);
      try { // keep phone screens on while transferring
        wakeLock = await (navigator as any).wakeLock?.request('screen');
      } catch { /* optional */ }
    });
    // Delay so any final queued messages are processed first.
    dc.addEventListener('close', () => setTimeout(() => fail('Connection lost. Keep both apps open and try again.'), 1500));
  }

  function createPeer() {
    const peer = new RTCPeerConnection({ iceServers });
    peer.onicecandidate = (e) => { if (e.candidate) signal({ type: 'ice-candidate', candidate: e.candidate }); };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') {
        fail('Could not connect the two devices. Put both on the same Wi-Fi or hotspot.');
      }
    };
    progress.emit({ phase: 'connecting' });
    timeout = setTimeout(() => fail('Connection timed out. Put both devices on the same Wi-Fi or hotspot.'), 30_000);
    return peer;
  }

  async function setRemote(sdp: RTCSessionDescriptionInit) {
    await pc!.setRemoteDescription(sdp);
    for (const c of candidates) await pc!.addIceCandidate(c);
    candidates = [];
  }

  async function onSignal(msg: any) {
    if (msg.type === 'peer-joined' && role === 'sender' && !pc) {
      pc = createPeer();
      const dc = pc.createDataChannel('file-transfer', { ordered: true });
      watch(dc);
      const connection = pc;
      dc.onopen = () => {
        const max = connection.sctp?.maxMessageSize || 65536;
        const sender = createSender(dc, files, progress, Math.min(max, 256 * 1024));
        senderStats = sender.stats;
        dc.onmessage = (e) => sender.onMessage(JSON.parse(e.data) as Control);
        sender.run().catch((err) => fail(err instanceof Error ? err.message : 'Sending failed.'));
      };
      await pc.setLocalDescription(await pc.createOffer());
      signal({ type: 'offer', sdp: pc.localDescription });
    } else if (msg.type === 'offer' && role === 'receiver' && !pc) {
      pc = createPeer();
      pc.ondatachannel = (e) => {
        watch(e.channel);
        const receiver = createReceiver(e.channel, progress, fail, (warning) => {
          log.push(`# warning: ${warning}`);
          progress.emit({ warning, log: [...log] });
        });
        recvStats = receiver.stats;
      };
      await setRemote(msg.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      signal({ type: 'answer', sdp: pc.localDescription });
    } else if (msg.type === 'answer' && pc) {
      await setRemote(msg.sdp);
    } else if (msg.type === 'ice-candidate') {
      if (pc?.remoteDescription) await pc.addIceCandidate(msg.candidate);
      else candidates.push(msg.candidate);
    } else if (msg.type === 'peer-disconnected') {
      // Once the DataChannel is open, signaling no longer matters.
      if (channel?.readyState !== 'open') fail('The other device left.');
    } else if (msg.type === 'error') {
      if (channel?.readyState !== 'open') fail(msg.message);
    }
  }

  function connect() {
    ws = new WebSocket(signalingUrl());
    let queue = Promise.resolve();
    ws.onopen = () => signal({ type: 'join', roomId, role });
    ws.onmessage = (e) => {
      queue = queue.then(() => onSignal(JSON.parse(e.data))).catch(() => fail('Connection setup failed.'));
    };
    ws.onclose = () => {
      if (closed || pc || finished()) return;
      // A waiting sender often gets suspended (e.g. while sharing the link): rejoin the same code.
      if (role === 'sender' && retries++ < 5) setTimeout(() => { if (!closed && !finished()) connect(); }, 1000);
      else fail('Cannot reach the signaling server.');
    };
  }

  function release() {
    clearTimeout(timeout);
    clearInterval(logTimer);
    wakeLock?.release().catch(() => {});
    ws.onclose = null;
    ws.close();
  }

  progress.emit();
  connect();

  return () => {
    if (!closed && !finished()) {
      log.push('# cancelled');
      progress.emit({ log: [...log] });
    }
    closed = true;
    progress.stop();
    release();
    channel?.close();
    pc?.close();
    progress.state.files.forEach((f) => f.url && URL.revokeObjectURL(f.url));
  };
}
