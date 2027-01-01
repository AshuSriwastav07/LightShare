import { Progress } from './progress';
import { createSender } from './sender';
import { createReceiver } from './receiver';
import { checkStorageWarning, createSink } from './storage';
import { download } from './download';
import type { Control, FileMeta, Route, Snapshot } from './types';

const env = import.meta.env;

const turnUrls = (env.VITE_TURN_URL ?? '')
  .split(',').map((s) => s.trim()).filter(Boolean);

const iceServers: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun1.l.google.com:19302'] },
  ...(turnUrls.length
    ? [{ urls: turnUrls, username: env.VITE_TURN_USER, credential: env.VITE_TURN_PASS }]
    : []),
];

const signalingUrl = () =>
  env.VITE_SIGNALING_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

const isSharedText = (name: string, size: number) =>
  (name === 'shared-text.txt' || name === 'shared-link.txt') && size <= 256 * 1024;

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

/** One pairing + transfer. Uses direct LAN TCP when running locally, WebRTC P2P online. */
export function startSession({ role, roomId, files = [], onChange }: SessionOptions) {
  const progress = new Progress(onChange);
  let closed = false;
  let localMode = false;
  let pc: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let ws: WebSocket;
  let retries = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let logTimer: ReturnType<typeof setInterval> | undefined;
  let wakeLock: { release(): Promise<void> } | undefined;
  let candidates: RTCIceCandidateInit[] = [];
  const localCands: string[] = [];
  const remoteCands: string[] = [];
  let activeUpload: AbortController | undefined;
  let activeDownload: AbortController | undefined;
  let senderStats: (() => { sent: number; acked: number; buffered: number }) | undefined;
  let recvStats: (() => { received: number; acked: number; pendingBytes: number }) | undefined;
  let localCompletedBytes = 0;
  let localCurrentIndex = -1;
  let localFinishedCount = 0;
  let lastCands = '';
  let logStart = 0;
  const log: string[] = [
    `# role=${role} ua=${navigator.userAgent}`,
    't_s,mbps,sent,acked,buffered,recvPending,ice,cands,rttMs,vis',
  ];

  const finished = () => progress.state.phase === 'completed' || progress.state.phase === 'error';

  const logLine = async (note?: string) => {
    const t = logStart ? ((performance.now() - logStart) / 1000).toFixed(1) : '0.0';
    let rtt = progress.state.rttMs;
    if (localMode) {
      lastCands = 'lan-tcp';
    } else if (pc && !closed) {
      const info = await inspectRoute(pc);
      if (info.cands) lastCands = info.cands;
      if (info.rttMs !== undefined) rtt = info.rttMs;
      if (info.route && !finished()) progress.emit({ route: info.route, rttMs: info.rttMs, log: [...log] });
    }
    const s = senderStats?.();
    const r = recvStats?.();
    const mbps = (progress.state.speed / 1048576).toFixed(2);
    const doneBytes = progress.state.done;
    const line = note
      ? `# t=${t}s ${note}`
      : `${t},${mbps},${s?.sent ?? doneBytes},${s?.acked ?? r?.acked ?? doneBytes},${s?.buffered ?? 0},${r?.pendingBytes ?? 0},${localMode ? 'lan-tcp' : (pc?.iceConnectionState ?? 'none')},${lastCands || '?'},${rtt ?? ''},${document.visibilityState}`;
    log.push(line);
    progress.emit({ log: [...log] });
  };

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

  const startWakeAndLog = () => {
    clearTimeout(timeout);
    logStart = performance.now();
    void logLine();
    logTimer = setInterval(() => {
      if (closed) return;
      if (finished()) {
        clearInterval(logTimer);
        void logLine(progress.state.phase === 'completed' ? 'completed' : undefined);
        return;
      }
      void logLine();
    }, 1000);
    (navigator as any).wakeLock?.request('screen').then((w: any) => { wakeLock = w; }).catch(() => {});
  };

  const startLocalFile = (index: number) => {
    const file = files[index];
    if (!file || closed || finished()) return;
    localCurrentIndex = index;
    const meta = progress.state.files[index];
    if (meta) meta.status = 'active';
    progress.emit();

    activeUpload = new AbortController();
    void fetch(`/transfer/${roomId}/file/${index}`, {
      method: 'POST',
      headers: {
        'content-type': file.type || 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
        'x-file-size': String(file.size),
      },
      body: file,
      signal: activeUpload.signal,
    }).catch((err) => {
      if (!closed && !finished() && err?.name !== 'AbortError') {
        fail('Local upload failed. Check both devices are on the same Wi-Fi/hotspot.');
      }
    });
  };

  const finishLocalFile = (idx: number, bytes: number, sha256?: string) => {
    const file = progress.state.files[idx];
    if (!file || file.status === 'verified' || file.status === 'failed') return;
    const ok = bytes === file.size;
    file.done = bytes;
    file.status = ok ? 'verified' : 'failed';
    localCompletedBytes += bytes;
    progress.state.done = localCompletedBytes;
    if (sha256) log.push(`# file=${idx} bytes=${bytes} ok=${ok} sha256=${sha256.slice(0, 12)}`);
    localFinishedCount++;
    if (localFinishedCount >= progress.state.files.length) {
      progress.stop();
      const allOk = progress.state.files.every((f) => f.status === 'verified');
      progress.emit(allOk
        ? { phase: 'completed', done: progress.state.total, eta: 0, log: [...log] }
        : { phase: 'error', error: 'Some files did not finish completely. Send them again.', log: [...log] });
    } else {
      progress.emit();
      if (role === 'receiver' && idx === localCurrentIndex) {
        const next = progress.state.files[idx + 1];
        if (next) void receiveLocalFile(next);
      }
    }
  };

  const receiveLocalFile = async (meta: FileMeta) => {
    if (closed || finished()) return;
    localCurrentIndex = meta.index;
    const file = progress.state.files[meta.index];
    if (file) file.status = 'active';
    progress.emit();

    const url = `/transfer/${roomId}/file/${meta.index}`;
    activeDownload = new AbortController();
    // Tell sender to start POST right after receiver starts GET inside this trusted HTTPS tab.
    // Using fetch() avoids Android Chrome blocking programmatic <a download> and self-signed Download Manager failures.
    const fetchPromise = fetch(url, { signal: activeDownload.signal });
    signal({ type: 'local-ready', index: meta.index });

    try {
      const res = await fetchPromise;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let gotBytes = 0;
      let blob: Blob;
      if (res.body && !isSharedText(meta.name, meta.size)) {
        const sink = await createSink(meta.size);
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value?.byteLength) continue;
          const ab = value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
            ? (value.buffer as ArrayBuffer)
            : value.slice().buffer;
          await sink.write(ab);
          gotBytes += value.byteLength;
          if (file) file.done = gotBytes;
          progress.state.done = localCompletedBytes + gotBytes;
        }
        blob = await sink.close(meta.mimeType);
      } else {
        blob = await res.blob();
        gotBytes = blob.size;
        if (file) file.done = gotBytes;
        progress.state.done = localCompletedBytes + gotBytes;
      }
      if (closed || finished()) return;
      if (file) {
        file.url = URL.createObjectURL(blob);
        if (!isSharedText(meta.name, meta.size)) download(file.url, meta.name);
      }
      finishLocalFile(meta.index, gotBytes);
    } catch (err) {
      if (!closed && !finished() && (err as Error)?.name !== 'AbortError') {
        fail(`Local download failed (${err instanceof Error ? err.message : 'network error'}).`);
      }
    }
  };

  function watch(dc: RTCDataChannel) {
    channel = dc;
    dc.binaryType = 'arraybuffer';
    dc.addEventListener('open', () => startWakeAndLog());
    // Delay so any final queued messages are processed first.
    dc.addEventListener('close', () => setTimeout(() => fail('Connection lost. Keep both apps open and try again.'), 1500));
  }

  const summarizeCand = (c: RTCIceCandidateInit & { type?: string | null; protocol?: string | null; address?: string | null }) => {
    if (c.type || c.protocol || c.address) return `${c.type ?? '?'} ${c.protocol ?? '?'} ${c.address ?? ''}`.trim();
    const raw = c.candidate ?? '';
    const m = raw.match(/candidate:\S+\s+\d+\s+(\S+)\s+\d+\s+(\S+)\s+\d+\s+typ\s+(\S+)/i);
    return m ? `${m[3]} ${m[1]} ${m[2]}` : raw.slice(0, 48);
  };

  function createPeer() {
    const peer = new RTCPeerConnection({ iceServers });
    peer.onicecandidate = (e) => {
      if (e.candidate) {
        localCands.push(summarizeCand(e.candidate));
        signal({ type: 'ice-candidate', candidate: e.candidate });
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') {
        fail(
          `Could not connect (ice=${peer.iceConnectionState}, local=${localCands.length} [${localCands.join(', ')}], remote=${remoteCands.length} [${remoteCands.join(', ')}]).`,
        );
      }
    };
    progress.emit({ phase: 'connecting' });
    timeout = setTimeout(() => {
      fail(
        `Connection timed out (ice=${peer.iceConnectionState}, local=${localCands.length} [${localCands.join(', ')}], remote=${remoteCands.length} [${remoteCands.join(', ')}]).`,
      );
    }, 30_000);
    return peer;
  }

  async function setRemote(sdp: RTCSessionDescriptionInit) {
    await pc!.setRemoteDescription(sdp);
    for (const c of candidates) await pc!.addIceCandidate(c);
    candidates = [];
  }

  async function onSignal(msg: any) {
    if (msg.type === 'peer-joined' && role === 'sender') {
      // Local LAN fast-lane: bypasses WebRTC/mDNS/firewall issues at full native TCP speed.
      if (!env.VITE_SIGNALING_URL && msg.localTransfer) {
        localMode = true;
        const meta: FileMeta[] = files.map((f, index) => ({
          index, name: f.name, size: f.size, mimeType: f.type || 'application/octet-stream',
        }));
        localCompletedBytes = 0;
        localFinishedCount = 0;
        progress.state.files = meta.map((m) => ({ ...m, done: 0, status: 'pending' }));
        progress.state.total = files.reduce((sum, f) => sum + f.size, 0);
        progress.emit({ route: 'local', rttMs: undefined });
        progress.start();
        startWakeAndLog();
        log.push('# transport=local-lan-tcp');
        signal({ type: 'local-manifest', files: meta });
        return;
      }
      if (!pc) {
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
      }
    } else if (msg.type === 'local-manifest' && role === 'receiver' && !env.VITE_SIGNALING_URL) {
      localMode = true;
      const meta = msg.files as FileMeta[];
      localCompletedBytes = 0;
      localFinishedCount = 0;
      progress.state.files = meta.map((m) => ({ ...m, done: 0, status: 'pending' }));
      progress.state.total = meta.reduce((sum, f) => sum + f.size, 0);
      progress.emit({ route: 'local', rttMs: undefined });
      progress.start();
      startWakeAndLog();
      log.push('# transport=local-lan-tcp');
      const warning = await checkStorageWarning(meta);
      if (warning) {
        log.push(`# warning: ${warning}`);
        progress.emit({ warning, log: [...log] });
      }
      if (meta.length > 0) void receiveLocalFile(meta[0]);
    } else if (msg.type === 'local-ready' && role === 'sender' && localMode) {
      startLocalFile(Number(msg.index));
    } else if (msg.type === 'local-progress' && localMode && role === 'sender') {
      const idx = Number(msg.index);
      const file = progress.state.files[idx];
      if (file) {
        file.done = Number(msg.bytes);
        progress.state.done = localCompletedBytes + file.done;
      }
    } else if (msg.type === 'local-file-done' && localMode && role === 'sender') {
      finishLocalFile(Number(msg.index), Number(msg.bytes), String(msg.sha256));
    } else if (msg.type === 'local-file-done' && localMode && role === 'receiver') {
      log.push(`# server-file=${Number(msg.index)} bytes=${Number(msg.bytes)} sha256=${String(msg.sha256).slice(0, 12)}`);
    } else if (msg.type === 'local-error' && localMode) {
      fail(String(msg.message || 'Local transfer failed.'));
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
      remoteCands.push(summarizeCand(msg.candidate));
      if (pc?.remoteDescription) await pc.addIceCandidate(msg.candidate);
      else candidates.push(msg.candidate);
    } else if (msg.type === 'peer-disconnected') {
      // Once the WebRTC DataChannel is open, signaling no longer matters.
      if (channel?.readyState !== 'open' && !finished()) fail('The other device left.');
    } else if (msg.type === 'error') {
      if (channel?.readyState !== 'open' && !finished()) fail(msg.message);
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
      if (closed || pc || localMode || finished()) return;
      if (retries++ < 5) setTimeout(() => { if (!closed && !finished()) connect(); }, 1000);
      else fail('Cannot reach the signaling server.');
    };
  }

  function release() {
    clearTimeout(timeout);
    clearInterval(logTimer);
    activeUpload?.abort();
    activeDownload?.abort();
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
