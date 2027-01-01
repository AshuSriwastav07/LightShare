import type { FileMeta } from './types';

/** Where received bytes go: private on-disk storage (OPFS) when possible, memory otherwise. */
export interface Sink {
  write(chunk: ArrayBuffer): Promise<void> | void;
  close(mimeType: string): Promise<Blob>;
}

const DIR = 'lightshare';
const FLUSH = 8 * 1024 * 1024;
const OPFS_MIN_SIZE = 64 * 1024 * 1024;

export async function checkStorageWarning(files: FileMeta[]): Promise<string | undefined> {
  const largest = files.reduce((m, f) => Math.max(m, f.size), 0);
  if (largest <= OPFS_MIN_SIZE) return undefined;
  const needMb = Math.ceil((largest * 2) / 1048576);
  if (!navigator.storage?.getDirectory) {
    return `Browser storage (OPFS) is unavailable. A ${Math.round(largest / 1048576)} MB file will be kept in memory and may fail.`;
  }
  try {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    const free = quota - usage;
    if (free <= largest * 2) {
      return `Low browser storage: ${Math.max(0, Math.round(free / 1048576))} MB free, need ~${needMb} MB for OPFS. This file will be kept in memory and may fail.`;
    }
  } catch {
    return `Could not verify browser storage for a ${Math.round(largest / 1048576)} MB file. It may fall back to memory and fail.`;
  }
  return undefined;
}

async function directory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create: true });
}

/** Deletes files left over from sessions older than a day. */
export async function cleanOldFiles() {
  try {
    const dir = await directory();
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      if (Date.now() - Number(name.split('-')[0]) > 86_400_000) await dir.removeEntry(name);
    }
  } catch { /* OPFS unavailable */ }
}

export async function createSink(size: number): Promise<Sink> {
  let handle: FileSystemFileHandle | undefined;
  let stream: FileSystemWritableFileStream | undefined;
  // OPFS createWritable() uses a swap file on the main thread and is slow on Android Chrome;
  // skip it for smaller files that fit safely in memory.
  if (size > OPFS_MIN_SIZE) {
    try {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      if (quota - usage > size * 2) {
        const dir = await directory();
        handle = await dir.getFileHandle(`${Date.now()}-${crypto.randomUUID()}`, { create: true });
        stream = await handle.createWritable();
      }
    } catch { stream = undefined; }
  }

  let pending: ArrayBuffer[] = [];
  let pendingBytes = 0;
  const parts: Blob[] = [];
  const flush = (): Promise<void> | void => {
    if (!pendingBytes) return;
    const blob = new Blob(pending);
    pending = [];
    pendingBytes = 0;
    if (stream) return stream.write(blob);
    parts.push(blob);
  };

  return {
    write(chunk) {
      pending.push(chunk);
      pendingBytes += chunk.byteLength;
      if (pendingBytes >= FLUSH) return flush();
    },
    async close(mimeType) {
      await flush();
      if (!stream || !handle) return new Blob(parts, { type: mimeType });
      await stream.close();
      const file = await handle.getFile();
      return file.slice(0, file.size, mimeType); // still disk-backed
    },
  };
}
