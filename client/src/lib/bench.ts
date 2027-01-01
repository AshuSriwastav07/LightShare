import { createSHA256 } from 'hash-wasm';
import type { Route } from './types';

const env = import.meta.env;
const SLAB = 4 * 1024 * 1024;

const iceServers: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ...(env.VITE_TURN_URL
    ? [{ urls: env.VITE_TURN_URL, username: env.VITE_TURN_USER, credential: env.VITE_TURN_PASS }]
    : []),
];

const signalingUrl = () =>
  env.VITE_SIGNALING_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export interface IceDetails {
  route: Route;
  localType: string;
  remoteType: string;
  protocol: string;
  localAddr?: string;
  remoteAddr?: string;
  rttMs?: number;
  maxMessageSize?: number;
}

export interface ThroughputResult {
  bytes: number;
  elapsedMs: number;
  mbPerSec: number;
  detail?: string;
}

export interface RawBenchRun {
  id: number;
  chunkSize: number;
  highWater: number;
  lowWater: number;
  totalBytes: number;
  senderBytes: number;
  senderMs: number;
  senderMbPerSec: number;
  receiverBytes?: number;
  receiverMs?: number;
  receiverMbPerSec?: number;
  rttAvgMs?: number;
  rttMinMs?: number;
  rttMaxMs?: number;
  route?: Route;
  localType?: string;
  remoteType?: string;
  protocol?: string;
}

export interface BenchSessionSnapshot {
  status: 'waiting' | 'connecting' | 'ready' | 'running' | 'error';
  error?: string;
  ice?: IceDetails;
  rttAvgMs?: number;
  rttMinMs?: number;
  rttMaxMs?: number;
  liveMbPerSec?: number;
  liveBytes?: number;
  liveTotal?: number;
  runs: RawBenchRun[];
}

type BenchMsg =
  | {
      type: 'bench-start';
      id: number;
      totalBytes: number;
      chunkSize: number;
      highWater: number;
      lowWater: number;
    }
  | { type: 'bench-end'; id: number; senderBytes: number; senderMs: number }
  | { type: 'bench-report'; id: number; receiverBytes: number; receiverMs: number; receiverMbPerSec: number };

const toMbPerSec = (bytes: number, ms: number) => (ms > 0 ? bytes / 1048576 / (ms / 1000) : 0);

function makePatternSlab(size = SLAB): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(size));
  for (let i = 0; i < size; i += 4096) {
    buf[i] = (i >>> 12) & 0xff;
    if (i + 1 < size) buf[i + 1] = 0xa5;
  }
  return buf;
}

function summarizeRtt(samples: number[]) {
  if (!samples.length) return {};
  let min = samples[0];
  let max = samples[0];
  let sum = 0;
  for (const s of samples) {
    if (s < min) min = s;
    if (s > max) max = s;
    sum += s;
  }
  return {
    rttAvgMs: Math.round((sum / samples.length) * 10) / 10,
    rttMinMs: Math.round(min * 10) / 10,
    rttMaxMs: Math.round(max * 10) / 10,
  };
}

export async function inspectIceDetails(pc: RTCPeerConnection): Promise<IceDetails | undefined> {
  const stats = await pc.getStats();
  let pairId: string | undefined;
  stats.forEach((s) => {
    if (s.type === 'transport' && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
  });
  let pair = pairId ? stats.get(pairId) : undefined;
  if (!pair) {
    stats.forEach((s) => {
      if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s;
    });
  }
  if (!pair) return undefined;

  const local = stats.get(pair.localCandidateId) as Record<string, unknown> | undefined;
  const remote = stats.get(pair.remoteCandidateId) as Record<string, unknown> | undefined;
  const localType = String(local?.candidateType ?? 'unknown');
  const remoteType = String(remote?.candidateType ?? 'unknown');
  const protocol = String(local?.protocol ?? remote?.protocol ?? 'unknown');
  const route: Route =
    localType === 'relay' || remoteType === 'relay'
      ? 'relay'
      : [localType, remoteType].every((t) => t === 'host' || t === 'prflx')
        ? 'local'
        : 'direct';

  const addr = (c?: Record<string, unknown>) => {
    const host = (c?.address ?? c?.ip) as string | undefined;
    const port = c?.port as number | undefined;
    return host ? (port ? `${host}:${port}` : host) : undefined;
  };
  const rttMs =
    typeof pair.currentRoundTripTime === 'number'
      ? Math.round(pair.currentRoundTripTime * 10000) / 10
      : undefined;

  return {
    route,
    localType,
    remoteType,
    protocol,
    localAddr: addr(local),
    remoteAddr: addr(remote),
    rttMs,
    maxMessageSize: pc.sctp?.maxMessageSize || undefined,
  };
}

/** (b) File reading benchmark: 4 MB slices with 1 read-ahead (matches sender.ts pattern). */
export async function benchFileRead(
  file: File,
  onProgress?: (done: number, total: number) => void,
): Promise<ThroughputResult> {
  const start = performance.now();
  const read = (at: number) => file.slice(at, at + SLAB).arrayBuffer();
  let next = file.size ? read(0) : null;
  let bytes = 0;
  for (let offset = 0; next; offset += SLAB) {
    const buf = await next;
    next = offset + SLAB < file.size ? read(offset + SLAB) : null;
    next?.catch(() => {});
    bytes += buf.byteLength;
    onProgress?.(bytes, file.size);
  }
  const elapsedMs = performance.now() - start;
  return { bytes, elapsedMs, mbPerSec: toMbPerSec(bytes, elapsedMs), detail: file.name };
}

/** (c) Pure in-memory SHA-256 benchmark using hash-wasm (zero disk I/O). */
export async function benchSha256(
  totalBytes: number,
  onProgress?: (done: number, total: number) => void,
): Promise<ThroughputResult> {
  const slab = makePatternSlab(Math.min(SLAB, totalBytes));
  const hasher = await createSHA256();
  hasher.init();
  const start = performance.now();
  let bytes = 0;
  while (bytes < totalBytes) {
    const len = Math.min(slab.length, totalBytes - bytes);
    hasher.update(len === slab.length ? slab : slab.subarray(0, len));
    bytes += len;
    onProgress?.(bytes, totalBytes);
  }
  const digest = hasher.digest('hex');
  const elapsedMs = performance.now() - start;
  return {
    bytes,
    elapsedMs,
    mbPerSec: toMbPerSec(bytes, elapsedMs),
    detail: `sha256 ${digest.slice(0, 10)}…`,
  };
}

async function getBenchOpfsDir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('lightshare', { create: true });
}

async function checkOpfsQuota(totalBytes: number) {
  if (!navigator.storage?.getDirectory) {
    throw new Error('OPFS is not supported in this browser.');
  }
  const estimate = await navigator.storage.estimate?.();
  if (estimate?.quota !== undefined && estimate?.usage !== undefined) {
    const free = estimate.quota - estimate.usage;
    if (free < totalBytes + 16 * 1024 * 1024) {
      throw new Error(`Not enough OPFS quota (${Math.round(free / 1048576)} MB free).`);
    }
  }
}

/** (d1) OPFS write benchmark using createWritable() with 4 MB batches (current design). */
export async function benchOpfsWritable(
  totalBytes: number,
  onProgress?: (done: number, total: number) => void,
): Promise<ThroughputResult> {
  await checkOpfsQuota(totalBytes);
  const dir = await getBenchOpfsDir();
  const name = `bench-writable-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const slab = makePatternSlab(Math.min(SLAB, totalBytes));
  const start = performance.now();
  let bytes = 0;
  try {
    const handle = await dir.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    while (bytes < totalBytes) {
      const len = Math.min(slab.length, totalBytes - bytes);
      const chunk = len === slab.length ? slab : slab.subarray(0, len);
      await stream.write(chunk);
      bytes += len;
      onProgress?.(bytes, totalBytes);
    }
    await stream.close();
  } finally {
    await dir.removeEntry(name).catch(() => {});
  }
  const elapsedMs = performance.now() - start;
  return { bytes, elapsedMs, mbPerSec: toMbPerSec(bytes, elapsedMs), detail: 'createWritable() · 4 MB' };
}

/** (d2) OPFS write benchmark using createSyncAccessHandle() inside a Web Worker. */
export async function benchOpfsSyncWorker(
  totalBytes: number,
  onProgress?: (done: number, total: number) => void,
): Promise<ThroughputResult> {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Workers are not supported.');
  }
  await checkOpfsQuota(totalBytes);
  const name = `bench-sync-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const workerSrc = `
    self.onmessage = async (e) => {
      const { name, totalBytes, slabSize } = e.data;
      let dir, handle, access;
      try {
        const root = await navigator.storage.getDirectory();
        dir = await root.getDirectoryHandle('lightshare', { create: true });
        handle = await dir.getFileHandle(name, { create: true });
        if (typeof handle.createSyncAccessHandle !== 'function') {
          throw new Error('createSyncAccessHandle() is not supported in this browser.');
        }
        const t0 = performance.now();
        access = await handle.createSyncAccessHandle();
        const slab = new Uint8Array(Math.min(slabSize, totalBytes));
        for (let i = 0; i < slab.length; i += 4096) {
          slab[i] = (i >>> 12) & 0xff;
          if (i + 1 < slab.length) slab[i + 1] = 0xa5;
        }
        let written = 0;
        while (written < totalBytes) {
          const len = Math.min(slab.length, totalBytes - written);
          const slice = len === slab.length ? slab : slab.subarray(0, len);
          access.write(slice, { at: written });
          written += len;
          if (written % (16 * 1024 * 1024) === 0 || written === totalBytes) {
            self.postMessage({ type: 'progress', done: written });
          }
        }
        access.flush();
        access.close();
        access = undefined;
        const elapsedMs = performance.now() - t0;
        self.postMessage({ type: 'done', bytes: written, elapsedMs });
      } catch (err) {
        self.postMessage({ type: 'error', message: err && err.message ? err.message : String(err) });
      } finally {
        try { if (access) access.close(); } catch {}
        try { if (dir) await dir.removeEntry(name); } catch {}
      }
    };
  `;
  const url = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
  const worker = new Worker(url);
  try {
    return await new Promise<ThroughputResult>((resolve, reject) => {
      worker.onmessage = (e) => {
        const msg = e.data as { type: string; done?: number; bytes?: number; elapsedMs?: number; message?: string };
        if (msg.type === 'progress' && typeof msg.done === 'number') {
          onProgress?.(msg.done, totalBytes);
        } else if (msg.type === 'done' && typeof msg.bytes === 'number' && typeof msg.elapsedMs === 'number') {
          resolve({
            bytes: msg.bytes,
            elapsedMs: msg.elapsedMs,
            mbPerSec: toMbPerSec(msg.bytes, msg.elapsedMs),
            detail: 'createSyncAccessHandle() · worker',
          });
        } else if (msg.type === 'error') {
          reject(new Error(msg.message || 'OPFS sync worker failed.'));
        }
      };
      worker.onerror = (err) => reject(new Error(err.message || 'OPFS sync worker crashed.'));
      worker.postMessage({ name, totalBytes, slabSize: SLAB });
    });
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
}

export interface BenchSessionOptions {
  role: 'sender' | 'receiver';
  roomId: string;
  onChange: (s: BenchSessionSnapshot) => void;
}

export interface RawRunOptions {
  totalBytes: number;
  chunkSize: number;
  highWater: number;
  lowWater: number;
}

export interface BenchSessionController {
  runRaw: (opts: RawRunOptions) => Promise<void>;
  stop: () => void;
}

/** (a) Paired raw DataChannel benchmark: in-memory bytes, no hashing, no disk I/O. */
export function startBenchSession({ role, roomId, onChange }: BenchSessionOptions): BenchSessionController {
  const state: BenchSessionSnapshot = { status: 'waiting', runs: [] };
  const emit = (patch: Partial<BenchSessionSnapshot> = {}) => {
    Object.assign(state, patch);
    onChange({ ...state, runs: state.runs.map((r) => ({ ...r })) });
  };

  let closed = false;
  let pc: RTCPeerConnection | undefined;
  let dc: RTCDataChannel | undefined;
  let ws: WebSocket;
  let statsTimer: ReturnType<typeof setInterval> | undefined;
  let candidates: RTCIceCandidateInit[] = [];
  let rttSamples: number[] = [];
  let runRttSamples: number[] = [];
  let nextRunId = 1;
  let wake: (() => void) | null = null;
  let wakeLock: { release(): Promise<void> } | undefined;
  const signalWake = () => {
    wake?.();
    wake = null;
  };

  // Receiver state
  let activeRecv: {
    id: number;
    totalBytes: number;
    chunkSize: number;
    highWater: number;
    lowWater: number;
    bytes: number;
    firstAt: number;
    lastEmit: number;
  } | null = null;

  const signal = (msg: object) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const fail = (error: string) => {
    if (closed) return;
    emit({ status: 'error', error });
    cleanup();
  };

  const sendCtrl = (msg: BenchMsg) => {
    if (dc?.readyState === 'open') dc.send(JSON.stringify(msg));
  };

  const pollStats = async () => {
    if (!pc || closed) return;
    const ice = await inspectIceDetails(pc);
    if (!ice) return;
    if (ice.rttMs !== undefined) {
      rttSamples.push(ice.rttMs);
      runRttSamples.push(ice.rttMs);
    }
    emit({ ice, ...summarizeRtt(rttSamples) });
  };

  function watchChannel(channel: RTCDataChannel) {
    dc = channel;
    channel.binaryType = 'arraybuffer';
    channel.addEventListener('bufferedamountlow', signalWake);
    channel.addEventListener('close', () => {
      signalWake();
      if (!closed && state.status !== 'error') fail('DataChannel closed.');
    });
    channel.addEventListener('open', async () => {
      try {
        wakeLock = await (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen');
      } catch {
        // optional
      }
      await pollStats();
      statsTimer = setInterval(pollStats, 500);
      emit({ status: 'ready' });
    });

    channel.onmessage = (e) => {
      if (typeof e.data !== 'string') {
        if (!activeRecv) return;
        const now = performance.now();
        if (activeRecv.firstAt === 0) activeRecv.firstAt = now;
        activeRecv.bytes += e.data.byteLength;
        if (now - activeRecv.lastEmit >= 200) {
          activeRecv.lastEmit = now;
          const elapsed = now - activeRecv.firstAt;
          emit({
            liveBytes: activeRecv.bytes,
            liveTotal: activeRecv.totalBytes,
            liveMbPerSec: toMbPerSec(activeRecv.bytes, elapsed),
          });
        }
        return;
      }

      const msg = JSON.parse(e.data) as BenchMsg;
      if (msg.type === 'bench-start') {
        runRttSamples = [];
        activeRecv = {
          id: msg.id,
          totalBytes: msg.totalBytes,
          chunkSize: msg.chunkSize,
          highWater: msg.highWater,
          lowWater: msg.lowWater,
          bytes: 0,
          firstAt: 0,
          lastEmit: 0,
        };
        emit({ status: 'running', liveBytes: 0, liveTotal: msg.totalBytes, liveMbPerSec: 0 });
      } else if (msg.type === 'bench-end' && activeRecv && activeRecv.id === msg.id) {
        const endAt = performance.now();
        const receiverMs = activeRecv.firstAt > 0 ? Math.max(1, endAt - activeRecv.firstAt) : 0;
        const receiverMbPerSec = toMbPerSec(activeRecv.bytes, receiverMs);
        const rtt = summarizeRtt(runRttSamples);
        const run: RawBenchRun = {
          id: msg.id,
          chunkSize: activeRecv.chunkSize,
          highWater: activeRecv.highWater,
          lowWater: activeRecv.lowWater,
          totalBytes: activeRecv.totalBytes,
          senderBytes: msg.senderBytes,
          senderMs: msg.senderMs,
          senderMbPerSec: toMbPerSec(msg.senderBytes, msg.senderMs),
          receiverBytes: activeRecv.bytes,
          receiverMs,
          receiverMbPerSec,
          ...rtt,
          route: state.ice?.route,
          localType: state.ice?.localType,
          remoteType: state.ice?.remoteType,
          protocol: state.ice?.protocol,
        };
        state.runs.push(run);
        activeRecv = null;
        sendCtrl({
          type: 'bench-report',
          id: msg.id,
          receiverBytes: run.receiverBytes!,
          receiverMs,
          receiverMbPerSec,
        });
        emit({
          status: 'ready',
          liveBytes: run.receiverBytes,
          liveTotal: run.totalBytes,
          liveMbPerSec: receiverMbPerSec,
        });
      } else if (msg.type === 'bench-report') {
        const run = state.runs.find((r) => r.id === msg.id);
        if (run) {
          run.receiverBytes = msg.receiverBytes;
          run.receiverMs = msg.receiverMs;
          run.receiverMbPerSec = msg.receiverMbPerSec;
          emit({ status: 'ready', liveMbPerSec: msg.receiverMbPerSec });
        }
      }
    };
  }

  let localCandidateCount = 0;
  let remoteCandidateCount = 0;
  const localCands: string[] = [];
  const remoteCands: string[] = [];

  function summarizeCandidate(c: { candidate?: string; type?: string | null; protocol?: string | null; address?: string | null }) {
    if (c.type || c.protocol || c.address) {
      return `${c.type ?? '?'} ${c.protocol ?? '?'} ${c.address ?? ''}`.trim();
    }
    const raw = c.candidate ?? '';
    const m = raw.match(/candidate:\S+\s+\d+\s+(\S+)\s+\d+\s+(\S+)\s+\d+\s+typ\s+(\S+)/i);
    return m ? `${m[3]} ${m[1]} ${m[2]}` : raw.slice(0, 48);
  }

  function createPeer() {
    const peer = new RTCPeerConnection({ iceServers });
    peer.onicecandidate = (e) => {
      if (e.candidate) {
        localCandidateCount++;
        localCands.push(summarizeCandidate(e.candidate));
        signal({ type: 'ice-candidate', candidate: e.candidate });
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === 'failed') {
        fail(
          `Could not connect (ice=${peer.iceConnectionState}, local=${localCandidateCount} [${localCands.join(', ')}], remote=${remoteCandidateCount} [${remoteCands.join(', ')}]). Keep both screens awake on the same Wi-Fi/hotspot.`,
        );
      }
    };
    emit({ status: 'connecting' });
    return peer;
  }

  async function setRemote(sdp: RTCSessionDescriptionInit) {
    await pc!.setRemoteDescription(sdp);
    for (const c of candidates) await pc!.addIceCandidate(c);
    candidates = [];
  }

  async function onSignal(msg: Record<string, unknown>) {
    if (msg.type === 'peer-joined' && role === 'sender' && !pc) {
      pc = createPeer();
      watchChannel(pc.createDataChannel('bench', { ordered: true }));
      await pc.setLocalDescription(await pc.createOffer());
      signal({ type: 'offer', sdp: pc.localDescription });
    } else if (msg.type === 'offer' && role === 'receiver' && !pc) {
      pc = createPeer();
      pc.ondatachannel = (e) => watchChannel(e.channel);
      await setRemote(msg.sdp as RTCSessionDescriptionInit);
      await pc.setLocalDescription(await pc.createAnswer());
      signal({ type: 'answer', sdp: pc.localDescription });
    } else if (msg.type === 'answer' && pc) {
      await setRemote(msg.sdp as RTCSessionDescriptionInit);
    } else if (msg.type === 'ice-candidate') {
      const cand = msg.candidate as RTCIceCandidateInit;
      remoteCandidateCount++;
      remoteCands.push(summarizeCandidate(cand));
      if (pc?.remoteDescription) await pc.addIceCandidate(cand);
      else candidates.push(cand);
    } else if (msg.type === 'peer-disconnected' && dc?.readyState !== 'open') {
      fail('The other device left.');
    } else if (msg.type === 'error' && dc?.readyState !== 'open') {
      fail(String(msg.message ?? 'Signaling error.'));
    }
  }

  function cleanup() {
    clearInterval(statsTimer);
    wakeLock?.release().catch(() => {});
    signalWake();
    ws.onclose = null;
    ws.close();
  }

  emit();
  ws = new WebSocket(signalingUrl());
  let queue = Promise.resolve();
  ws.onopen = () => signal({ type: 'join', roomId, role });
  ws.onmessage = (e) => {
    queue = queue
      .then(() => onSignal(JSON.parse(e.data) as Record<string, unknown>))
      .catch(() => fail('Benchmark signaling failed.'));
  };
  ws.onclose = () => {
    if (!closed && !pc && state.status !== 'error') fail('Cannot reach signaling server.');
  };

  async function runRaw({ totalBytes, chunkSize, highWater, lowWater }: RawRunOptions) {
    if (role !== 'sender' || !dc || !pc || dc.readyState !== 'open') {
      throw new Error('DataChannel is not open yet.');
    }
    const maxMsg = pc.sctp?.maxMessageSize || 65536;
    const effectiveChunk = Math.min(chunkSize, maxMsg);
    const id = nextRunId++;
    runRttSamples = [];
    const slab = makePatternSlab(Math.min(SLAB, Math.max(effectiveChunk, SLAB)));

    dc.bufferedAmountLowThreshold = lowWater;
    emit({ status: 'running', liveBytes: 0, liveTotal: totalBytes, liveMbPerSec: 0 });
    sendCtrl({ type: 'bench-start', id, totalBytes, chunkSize: effectiveChunk, highWater, lowWater });

    const waitLow = async () => {
      while (dc && dc.bufferedAmount > highWater) {
        if (dc.readyState !== 'open' || closed) throw new Error('Connection lost.');
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    };

    const start = performance.now();
    let sent = 0;
    let lastEmit = start;
    while (sent < totalBytes) {
      await waitLow();
      const remaining = totalBytes - sent;
      const offset = sent % slab.length;
      const len = Math.min(effectiveChunk, remaining, slab.length - offset);
      dc.send(slab.subarray(offset, offset + len));
      sent += len;
      const now = performance.now();
      if (now - lastEmit >= 200) {
        lastEmit = now;
        emit({ liveBytes: sent, liveTotal: totalBytes, liveMbPerSec: toMbPerSec(sent, now - start) });
      }
    }

    // Wait for SCTP buffer to drain so senderMs reflects actual network drain time.
    while (dc.bufferedAmount > 0) {
      if (dc.readyState !== 'open' || closed) throw new Error('Connection lost.');
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }

    const senderMs = Math.max(1, performance.now() - start);
    const senderMbPerSec = toMbPerSec(sent, senderMs);
    await pollStats();
    const run: RawBenchRun = {
      id,
      chunkSize: effectiveChunk,
      highWater,
      lowWater,
      totalBytes,
      senderBytes: sent,
      senderMs,
      senderMbPerSec,
      ...summarizeRtt(runRttSamples),
      route: state.ice?.route,
      localType: state.ice?.localType,
      remoteType: state.ice?.remoteType,
      protocol: state.ice?.protocol,
    };
    state.runs.push(run);
    sendCtrl({ type: 'bench-end', id, senderBytes: sent, senderMs });
    emit({ status: 'ready', liveBytes: sent, liveTotal: totalBytes, liveMbPerSec: senderMbPerSec });

    // Wait briefly for receiver report so sweeps record each run before starting the next.
    const waitDeadline = Date.now() + 5000;
    while (run.receiverMbPerSec === undefined && Date.now() < waitDeadline && !closed) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }

  return {
    runRaw,
    stop: () => {
      closed = true;
      cleanup();
      dc?.close();
      pc?.close();
    },
  };
}
