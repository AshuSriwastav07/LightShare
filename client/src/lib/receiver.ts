import { createSHA256 } from 'hash-wasm';
import type { Control } from './types';
import type { Progress } from './progress';
import { checkStorageWarning, createSink, type Sink } from './storage';
import { download } from './download';

const ACK_EVERY = 1024 * 1024;

export function createReceiver(
  channel: RTCDataChannel,
  progress: Progress,
  onFail: (m: string) => void,
  onWarn: (m: string) => void,
) {
  const hasherReady = createSHA256();
  let hasher: Awaited<typeof hasherReady> | undefined;
  let sink: Sink | undefined;
  let current = -1;
  let received = 0;
  let ackedAt = 0;
  let queuedBytes = 0;
  let finished = 0;
  let queue = Promise.resolve();

  const control = (msg: Control) => channel.send(JSON.stringify(msg));
  const ack = () => { ackedAt = received; control({ type: 'ack', bytes: received }); };

  function handle(data: string | ArrayBuffer): Promise<void> | void {
    if (typeof data !== 'string') {
      const file = progress.state.files[current];
      if (!sink || !hasher || !file || file.done + data.byteLength > file.size) {
        throw new Error('Unexpected data.');
      }
      hasher.update(new Uint8Array(data));
      const pending = sink.write(data);
      file.done += data.byteLength;
      received += data.byteLength;
      progress.state.done = received;
      if (received - ackedAt >= ACK_EVERY) ack();
      return pending;
    }
    const msg = JSON.parse(data) as Control;
    if (msg.type === 'manifest') {
      progress.state.files = msg.files.map((m) => ({ ...m, done: 0, status: 'pending' }));
      progress.state.total = msg.files.reduce((sum, f) => sum + f.size, 0);
      progress.start();
      return checkStorageWarning(msg.files).then((warning) => {
        if (warning) onWarn(warning);
      });
    } else if (msg.type === 'file-start') {
      current = msg.index;
      const file = progress.state.files[current];
      file.status = 'active';
      return (async () => {
        hasher = await hasherReady;
        hasher.init();
        sink = await createSink(file.size);
      })();
    } else if (msg.type === 'file-done') {
      const file = progress.state.files[msg.index];
      if (!sink || !hasher || !file) throw new Error('Unexpected data.');
      const ok = file.done === file.size && hasher.digest('hex') === msg.sha256;
      const activeSink = sink;
      sink = undefined;
      return activeSink.close(file.mimeType).then((blob) => {
        file.status = ok ? 'verified' : 'failed';
        if (ok) {
          file.url = URL.createObjectURL(blob);
          download(file.url, file.name);
        }
        ack();
        control({ type: 'file-result', index: msg.index, ok });
        if (++finished === progress.state.files.length) {
          progress.stop();
          const allOk = progress.state.files.every((f) => f.status === 'verified');
          progress.emit(allOk
            ? { phase: 'completed', eta: 0 }
            : { phase: 'error', error: 'Some files failed verification. Ask the sender to send them again.' });
        } else progress.emit();
      });
    }
  }

  channel.onmessage = (e) => {
    const size = typeof e.data === 'string' ? 0 : e.data.byteLength;
    queuedBytes += size;
    queue = queue
      .then(() => handle(e.data))
      .catch((err) => onFail(err instanceof Error ? err.message : 'Could not save the file.'))
      .finally(() => { queuedBytes -= size; });
  };

  return { stats: () => ({ received, acked: ackedAt, pendingBytes: queuedBytes }) };
}
