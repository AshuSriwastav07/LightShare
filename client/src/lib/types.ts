export type Phase = 'waiting' | 'connecting' | 'transferring' | 'completed' | 'error';
export type FileStatus = 'pending' | 'active' | 'verified' | 'failed';
export type Route = 'local' | 'direct' | 'relay';

export interface FileMeta { index: number; name: string; size: number; mimeType: string }
export interface FileState extends FileMeta { done: number; status: FileStatus; url?: string }

export interface Snapshot {
  phase: Phase;
  files: FileState[];
  total: number;
  done: number;
  /** bytes per second, smoothed */
  speed: number;
  /** bytes per second, overall transfer average */
  avgSpeed: number;
  /** bytes per second, minimum measured 1s window speed */
  minSpeed: number | null;
  /** bytes per second, peak measured 1s window speed */
  maxSpeed: number;
  /** recent smoothed speed samples for sparkline */
  speedHistory: number[];
  eta: number | null;
  route?: Route;
  rttMs?: number;
  warning?: string;
  log?: string[];
  error?: string;
}

/** Control messages on the DataChannel (strings). File bytes travel as binary messages. */
export type Control =
  | { type: 'manifest'; files: FileMeta[] }
  | { type: 'file-start'; index: number }
  | { type: 'file-done'; index: number; sha256: string }
  | { type: 'ack'; bytes: number }
  | { type: 'file-result'; index: number; ok: boolean };
