import { createSHA256 } from 'hash-wasm';
import type { Control, FileMeta } from './types';
import type { Progress } from './progress';

const SLAB = 4 * 1024 * 1024;        // one disk read
const HIGH_WATER = 8 * 1024 * 1024;  // pause sending above this
const LOW_WATER = 1024 * 1024;       // resume below this
const WINDOW = 32 * 1024 * 1024;     // max bytes the receiver has not yet consumed

export function createSender(channel: RTCDataChannel, files: File[], progress: Progress, chunkSize: number) {
  let sent = 0;
  let acked = 0;
  let results = 0;
  let wake: (() => void) | null = null;
  const signal = () => { wake?.(); wake = null; };

  channel.bufferedAmountLowThreshold = LOW_WATER;
  channel.addEventListener('bufferedamountlow', signal);
  channel.addEventListener('close', signal);

  const waitWhile = async (blocked: () => boolean) => {
    while (blocked()) {
      if (channel.readyState !== 'open') throw new Error('Connection lost.');
      await new Promise<void>((resolve) => {
        // Fallback timer prevents permanent stall if a browser misses bufferedamountlow.
        const timer = setTimeout(signal, 100);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  };
  const control = (msg: Control) => channel.send(JSON.stringify(msg));

  function onMessage(msg: Control) {
    if (msg.type === 'ack') {
      acked = msg.bytes;
      progress.state.done = acked; // progress = what actually arrived
      signal();
    } else if (msg.type === 'file-result') {
      const file = progress.state.files[msg.index];
      file.status = msg.ok ? 'verified' : 'failed';
      file.done = file.size;
      if (++results === files.length) {
        progress.stop();
        const ok = progress.state.files.every((f) => f.status === 'verified');
        progress.emit(ok
          ? { phase: 'completed', done: progress.state.total, eta: 0 }
          : { phase: 'error', error: 'Some files failed verification. Send them again.' });
      } else progress.emit();
    }
  }

  async function run() {
    const meta: FileMeta[] = files.map((f, index) => ({
      index, name: f.name, size: f.size, mimeType: f.type || 'application/octet-stream',
    }));
    progress.state.files = meta.map((m) => ({ ...m, done: 0, status: 'pending' }));
    progress.state.total = files.reduce((sum, f) => sum + f.size, 0);
    control({ type: 'manifest', files: meta });
    progress.start();

    const hasher = await createSHA256();
    const read = (file: File, at: number) => file.slice(at, at + SLAB).arrayBuffer();

    for (const [index, file] of files.entries()) {
      hasher.init();
      progress.state.files[index].status = 'active';
      control({ type: 'file-start', index });
      let next = file.size ? read(file, 0) : null;
      for (let offset = 0; next; offset += SLAB) {
        const slab = new Uint8Array(await next);
        // Read ahead so the disk works while the network drains.
        next = offset + SLAB < file.size ? read(file, offset + SLAB) : null;
        next?.catch(() => {}); // surfaced by the await above
        hasher.update(slab);
        for (let i = 0; i < slab.length; i += chunkSize) {
          await waitWhile(() => channel.bufferedAmount > HIGH_WATER || sent - acked > WINDOW);
          const chunk = slab.subarray(i, i + chunkSize);
          channel.send(chunk);
          sent += chunk.length;
          progress.state.files[index].done += chunk.length;
        }
      }
      control({ type: 'file-done', index, sha256: hasher.digest('hex') });
    }
  }

  return { run, onMessage, stats: () => ({ sent, acked, buffered: channel.bufferedAmount }) };
}
