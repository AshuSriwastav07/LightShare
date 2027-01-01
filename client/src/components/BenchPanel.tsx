import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Activity, AlertTriangle, Check, Copy, FilePlus2, Play } from 'lucide-react';
import {
  benchFileRead,
  benchOpfsSyncWorker,
  benchOpfsWritable,
  benchSha256,
  startBenchSession,
  type BenchSessionController,
  type BenchSessionSnapshot,
  type ThroughputResult,
} from '../lib/bench';
import { createRoomId } from '../lib/room';
import { formatBytes } from '../lib/format';
import CodeInput from './CodeInput';

const SIZES = [
  { label: '64 MB', bytes: 64 * 1024 * 1024 },
  { label: '128 MB', bytes: 128 * 1024 * 1024 },
  { label: '256 MB', bytes: 256 * 1024 * 1024 },
];

const CHUNKS = [
  { label: '16 KB', bytes: 16 * 1024 },
  { label: '64 KB', bytes: 64 * 1024 },
  { label: '128 KB', bytes: 128 * 1024 },
  { label: '256 KB', bytes: 256 * 1024 },
];

const WATERMARKS = [
  { label: '2 / 0.5 MB', high: 2 * 1024 * 1024, low: 512 * 1024 },
  { label: '4 / 1 MB', high: 4 * 1024 * 1024, low: 1024 * 1024 },
  { label: '8 / 1 MB', high: 8 * 1024 * 1024, low: 1024 * 1024 },
];

const CODE_TILE_STYLES = [
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-white text-[#1F2A1E]',
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-white text-[#1F2A1E]',
] as const;

const fmtMb = (v?: number) => (v === undefined ? '--' : `${v.toFixed(1)} MB/s`);
const fmtKb = (b: number) => `${Math.round(b / 1024)} KB`;

interface LocalState {
  running: string | null;
  progress: number;
  fileRead?: ThroughputResult;
  fileReadError?: string;
  sha256?: ThroughputResult;
  sha256Error?: string;
  opfsWritable?: ThroughputResult;
  opfsWritableError?: string;
  opfsSync?: ThroughputResult;
  opfsSyncError?: string;
}

export default function BenchPanel({ initialRoom }: { initialRoom: string | null }) {
  const [role, setRole] = useState<'sender' | 'receiver'>(initialRoom ? 'receiver' : 'sender');
  const [roomId, setRoomId] = useState(initialRoom ?? '');
  const [session, setSession] = useState<BenchSessionSnapshot | null>(null);
  const ctrl = useRef<BenchSessionController | null>(null);

  const [sizeIdx, setSizeIdx] = useState(1);
  const [chunkIdx, setChunkIdx] = useState(0);
  const [waterIdx, setWaterIdx] = useState(2);
  const [sweeping, setSweeping] = useState(false);
  const [runError, setRunError] = useState('');
  const [copied, setCopied] = useState(false);

  const [local, setLocal] = useState<LocalState>({ running: null, progress: 0 });

  const stopSession = () => {
    ctrl.current?.stop();
    ctrl.current = null;
    setSession(null);
    setRunError('');
    setSweeping(false);
  };

  const beginSession = (nextRole: 'sender' | 'receiver', id: string) => {
    ctrl.current?.stop();
    setRole(nextRole);
    setRoomId(id);
    setRunError('');
    ctrl.current = startBenchSession({ role: nextRole, roomId: id, onChange: setSession });
  };

  useEffect(() => {
    if (!initialRoom) return;
    const timer = setTimeout(() => beginSession('receiver', initialRoom), 0);
    return () => {
      clearTimeout(timer);
      ctrl.current?.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runLocalSuite = async () => {
    const totalBytes = SIZES[sizeIdx].bytes;
    setLocal((prev) => ({
      ...prev,
      running: 'SHA-256 (in-memory)',
      progress: 0,
      sha256Error: undefined,
      opfsWritableError: undefined,
      opfsSyncError: undefined,
    }));

    try {
      const sha256 = await benchSha256(totalBytes, (d, t) =>
        setLocal((p) => ({ ...p, progress: Math.round((d / t) * 100) })),
      );
      setLocal((p) => ({ ...p, sha256 }));
    } catch (err) {
      setLocal((p) => ({ ...p, sha256Error: err instanceof Error ? err.message : String(err) }));
    }

    setLocal((p) => ({ ...p, running: 'OPFS createWritable() (4 MB)', progress: 0 }));
    try {
      const opfsWritable = await benchOpfsWritable(totalBytes, (d, t) =>
        setLocal((p) => ({ ...p, progress: Math.round((d / t) * 100) })),
      );
      setLocal((p) => ({ ...p, opfsWritable }));
    } catch (err) {
      setLocal((p) => ({ ...p, opfsWritableError: err instanceof Error ? err.message : String(err) }));
    }

    setLocal((p) => ({ ...p, running: 'OPFS SyncAccessHandle (worker)', progress: 0 }));
    try {
      const opfsSync = await benchOpfsSyncWorker(totalBytes, (d, t) =>
        setLocal((p) => ({ ...p, progress: Math.round((d / t) * 100) })),
      );
      setLocal((p) => ({ ...p, opfsSync }));
    } catch (err) {
      setLocal((p) => ({ ...p, opfsSyncError: err instanceof Error ? err.message : String(err) }));
    }

    setLocal((p) => ({ ...p, running: null, progress: 0 }));
  };

  const runFileRead = async (list: FileList | null) => {
    if (!list?.length) return;
    const file = list[0];
    setLocal((p) => ({ ...p, running: `Reading ${file.name}`, progress: 0, fileReadError: undefined }));
    try {
      const fileRead = await benchFileRead(file, (d, t) =>
        setLocal((p) => ({ ...p, progress: t ? Math.round((d / t) * 100) : 100 })),
      );
      setLocal((p) => ({ ...p, fileRead, running: null, progress: 0 }));
    } catch (err) {
      setLocal((p) => ({
        ...p,
        fileReadError: err instanceof Error ? err.message : String(err),
        running: null,
        progress: 0,
      }));
    }
  };

  const runSingleRaw = async () => {
    if (!ctrl.current) return;
    setRunError('');
    try {
      await ctrl.current.runRaw({
        totalBytes: SIZES[sizeIdx].bytes,
        chunkSize: CHUNKS[chunkIdx].bytes,
        highWater: WATERMARKS[waterIdx].high,
        lowWater: WATERMARKS[waterIdx].low,
      });
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    }
  };

  const runChunkSweep = async () => {
    if (!ctrl.current) return;
    setRunError('');
    setSweeping(true);
    try {
      for (const c of CHUNKS) {
        await ctrl.current.runRaw({
          totalBytes: SIZES[sizeIdx].bytes,
          chunkSize: c.bytes,
          highWater: WATERMARKS[waterIdx].high,
          lowWater: WATERMARKS[waterIdx].low,
        });
      }
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setSweeping(false);
    }
  };

  const copyResults = async () => {
    const payload = {
      userAgent: navigator.userAgent,
      ice: session?.ice,
      rttSummary: {
        avgMs: session?.rttAvgMs,
        minMs: session?.rttMinMs,
        maxMs: session?.rttMaxMs,
      },
      rawDataChannelRuns: session?.runs ?? [],
      localBenchmarks: {
        fileRead: local.fileRead ?? local.fileReadError,
        sha256: local.sha256 ?? local.sha256Error,
        opfsWritable: local.opfsWritable ?? local.opfsWritableError,
        opfsSyncWorker: local.opfsSync ?? local.opfsSyncError,
      },
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setRunError('Could not copy to clipboard.');
    }
  };

  const qrLink = `${location.origin}/?bench=1&room=${roomId}`;
  const bestRecv = session?.runs.reduce((m, r) => Math.max(m, r.receiverMbPerSec ?? 0), 0) ?? 0;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center justify-between gap-2 py-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F5B301] text-[#1F2A1E]">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-display text-[15px] font-bold text-[#1F2A1E]">Benchmark (?bench=1)</span>
        </div>
        <a
          href={location.pathname}
          className="inline-flex min-h-[44px] items-center rounded-full px-3 text-sm font-bold text-[#1F2A1E] underline hover:bg-white"
        >
          Exit
        </a>
      </div>

      <div className="card space-y-2.5 py-4">
        <p className="text-sm font-bold text-[#465044]">Payload size</p>
        <div className="grid grid-cols-3 gap-2">
          {SIZES.map((s, i) => (
            <button
              key={s.label}
              className={`min-h-[44px] rounded-full px-3 py-2 font-display text-sm font-bold transition-[transform,background-color] active:scale-[0.97] ${
                sizeIdx === i
                  ? 'bg-[#1F2A1E] text-white'
                  : 'border border-white bg-white text-[#1F2A1E]'
              }`}
              onClick={() => setSizeIdx(i)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <section className="card space-y-3.5">
        <h2 className="font-display text-lg font-extrabold text-[#1F2A1E]">Local benchmarks (b, c, d)</h2>
        <div className="flex flex-wrap gap-2">
          <label className="btn-ghost min-w-[140px] flex-1 cursor-pointer">
            <FilePlus2 className="h-4 w-4 text-[#C73A1D]" aria-hidden="true" />
            <span>File read (b)</span>
            <input
              type="file"
              className="sr-only"
              onClick={(e) => { e.currentTarget.value = ''; }}
              onChange={(e) => void runFileRead(e.currentTarget.files)}
            />
          </label>
          <button
            className="btn-primary min-w-[140px] flex-1"
            disabled={local.running !== null}
            onClick={() => void runLocalSuite()}
          >
            <Play className="h-4 w-4" aria-hidden="true" /> Run c + d
          </button>
        </div>

        {local.running && (
          <div className="space-y-1.5 text-sm font-semibold text-[#1F2A1E]">
            <p>
              Running {local.running}… {local.progress}%
            </p>
            <div className="h-3 overflow-hidden rounded-full bg-[#1F2A1E]/15">
              <div className="h-full rounded-full bg-[#17734A]" style={{ width: `${local.progress}%` }} />
            </div>
          </div>
        )}

        <div className="divide-y divide-[#1F2A1E]/12 text-sm">
          <ResultRow label="(b) File read (4 MB)" result={local.fileRead} error={local.fileReadError} />
          <ResultRow label="(c) SHA-256" result={local.sha256} error={local.sha256Error} />
          <ResultRow label="(d1) OPFS createWritable()" result={local.opfsWritable} error={local.opfsWritableError} />
          <ResultRow label="(d2) OPFS SyncAccessHandle" result={local.opfsSync} error={local.opfsSyncError} />
        </div>
      </section>

      <section className="card space-y-3.5">
        <h2 className="font-display text-lg font-extrabold text-[#1F2A1E]">(a) Raw DataChannel</h2>
        <p className="text-sm font-medium text-[#465044]">
          In-memory bytes only — no disk read, no SHA-256, no OPFS write.
        </p>

        {!session && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <button
                className={role === 'sender' ? 'btn bg-[#1F2A1E] text-white' : 'btn-ghost'}
                onClick={() => setRole('sender')}
              >
                Sender
              </button>
              <button
                className={role === 'receiver' ? 'btn bg-[#1F2A1E] text-white' : 'btn-ghost'}
                onClick={() => setRole('receiver')}
              >
                Receiver
              </button>
            </div>
            {role === 'sender' ? (
              <button className="btn-primary w-full" onClick={() => beginSession('sender', createRoomId())}>
                Create benchmark QR code
              </button>
            ) : (
              <CodeInput onRoom={(id) => beginSession('receiver', id)} />
            )}
          </div>
        )}

        {session && session.status === 'waiting' && role === 'sender' && (
          <div className="flex flex-col items-center gap-3 text-center">
            <div className="rounded-[22px] bg-white p-4 shadow-[0_8px_24px_rgba(31,42,30,0.1)]">
              <QRCodeSVG value={qrLink} size={200} level="M" marginSize={3} fgColor="#1F2A1E" bgColor="#FFFFFF" />
            </div>
            <div className="flex items-center justify-center gap-1.5 sm:gap-2">
              {roomId.split('').map((ch, i) => (
                <span
                  key={`${ch}-${i}`}
                  className={`flex h-11 w-9 items-center justify-center rounded-xl border border-white font-display text-lg font-extrabold shadow-sm ${CODE_TILE_STYLES[i % CODE_TILE_STYLES.length]}`}
                >
                  {ch}
                </span>
              ))}
            </div>
            <p className="break-all text-sm font-medium text-[#465044]">
              Open <span className="font-bold text-[#1F2A1E]">{location.origin}/?bench=1</span> and enter this code.
            </p>
            <button className="btn-ghost w-full" onClick={stopSession}>
              Cancel
            </button>
          </div>
        )}

        {session && session.status === 'connecting' && (
          <p className="text-sm font-semibold text-[#465044]">Connecting WebRTC DataChannel…</p>
        )}

        {(session?.status === 'error' || runError) && (
          <p role="alert" className="flex gap-2 rounded-2xl bg-[#C73A1D] p-3.5 text-sm font-semibold text-white">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="break-words">{session?.error || runError}</span>
          </p>
        )}

        {session?.ice && (
          <div className="rounded-2xl border border-[#1F2A1E]/15 bg-white p-3.5 text-sm tabular-nums">
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <span className="font-semibold text-[#465044]">Route</span>
              <span className="font-bold text-[#17734A]">
                {session.ice.route} ({session.ice.localType} → {session.ice.remoteType}, {session.ice.protocol})
              </span>
              <span className="font-semibold text-[#465044]">RTT (latest / avg)</span>
              <span className="font-bold text-[#1F2A1E]">
                {session.ice.rttMs ?? '--'} / {session.rttAvgMs ?? '--'} ms
                {session.rttMinMs !== undefined && session.rttMaxMs !== undefined
                  ? ` (${session.rttMinMs}–${session.rttMaxMs})`
                  : ''}
              </span>
              <span className="font-semibold text-[#465044]">sctp.maxMessageSize</span>
              <span className="font-bold text-[#1F2A1E]">
                {session.ice.maxMessageSize ? formatBytes(session.ice.maxMessageSize) : '--'}
              </span>
            </div>
          </div>
        )}

        {session && (session.status === 'ready' || session.status === 'running') && role === 'sender' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHUNKS.map((c, i) => (
                <button
                  key={c.label}
                  className={`min-h-[44px] rounded-full px-2 py-2 font-display text-sm font-bold transition-[transform,background-color] active:scale-[0.97] ${
                    chunkIdx === i ? 'bg-[#1F2A1E] text-white' : 'border border-white bg-white text-[#1F2A1E]'
                  }`}
                  onClick={() => setChunkIdx(i)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {WATERMARKS.map((w, i) => (
                <button
                  key={w.label}
                  className={`min-h-[44px] rounded-full px-2 py-2 text-sm font-bold transition-[transform,background-color] active:scale-[0.97] ${
                    waterIdx === i ? 'bg-[#1F2A1E] text-white' : 'border border-white bg-white text-[#1F2A1E]'
                  }`}
                  onClick={() => setWaterIdx(i)}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                className="btn-primary"
                disabled={session.status === 'running' || sweeping}
                onClick={() => void runSingleRaw()}
              >
                Run {CHUNKS[chunkIdx].label}
              </button>
              <button
                className="btn-ghost"
                disabled={session.status === 'running' || sweeping}
                onClick={() => void runChunkSweep()}
              >
                Sweep 16–256 KB
              </button>
            </div>
          </div>
        )}

        {session?.status === 'running' && (
          <div className="space-y-1.5 text-sm font-semibold tabular-nums text-[#1F2A1E]">
            <p>
              Transferring… {fmtMb(session.liveMbPerSec)} ({formatBytes(session.liveBytes ?? 0)} /{' '}
              {formatBytes(session.liveTotal ?? 0)})
            </p>
            <div className="h-3 overflow-hidden rounded-full bg-[#1F2A1E]/15">
              <div
                className="h-full rounded-full bg-[#17734A]"
                style={{
                  width: `${
                    session.liveTotal ? Math.min(100, ((session.liveBytes ?? 0) / session.liveTotal) * 100) : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}

        {session && session.runs.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="border-b-2 border-[#1F2A1E]/15 text-[#465044]">
                <tr>
                  <th className="py-2 pr-2">Chunk</th>
                  <th className="py-2 pr-2">H/L</th>
                  <th className="py-2 pr-2">Send</th>
                  <th className="py-2 pr-2">Recv</th>
                  <th className="py-2">RTT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2A1E]/10 text-[#1F2A1E]">
                {session.runs.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-2 font-bold">{fmtKb(r.chunkSize)}</td>
                    <td className="py-2 pr-2 text-[#465044]">
                      {Math.round(r.highWater / 1048576)}/{Math.round(r.lowWater / 1024)}K
                    </td>
                    <td className="py-2 pr-2">{r.senderMbPerSec.toFixed(1)}</td>
                    <td className="py-2 pr-2 font-extrabold text-[#17734A]">
                      {r.receiverMbPerSec !== undefined ? r.receiverMbPerSec.toFixed(1) : '…'}
                    </td>
                    <td className="py-2">{r.rttAvgMs !== undefined ? `${r.rttAvgMs} ms` : '--'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {bestRecv > 0 && bestRecv < 32 && (
              <p className="mt-2.5 rounded-2xl bg-[#F5B301] p-3 text-sm font-semibold text-[#1F2A1E]">
                Best raw throughput is {bestRecv.toFixed(1)} MB/s (&lt; 32 MB/s). The network/link is limiting speed.
              </p>
            )}
          </div>
        )}

        {session && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost min-w-[140px] flex-1" onClick={() => void copyResults()}>
              {copied ? <Check className="h-4 w-4 text-[#17734A]" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? 'Copied JSON' : 'Copy results'}
            </button>
            <button className="btn-ghost" onClick={stopSession}>
              Disconnect
            </button>
          </div>
        )}
      </section>

      {!session && (
        <button className="btn-ghost w-full" onClick={() => void copyResults()}>
          {copied ? <Check className="h-4 w-4 text-[#17734A]" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          {copied ? 'Copied JSON' : 'Copy local results'}
        </button>
      )}
    </div>
  );
}

function ResultRow({ label, result, error }: { label: string; result?: ThroughputResult; error?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-bold text-[#1F2A1E]">{label}</p>
        {result?.detail && <p className="line-clamp-2 break-words text-sm text-[#465044]">{result.detail}</p>}
        {error && <p className="break-words text-sm font-semibold text-[#C73A1D]">{error}</p>}
      </div>
      <div className="shrink-0 text-right tabular-nums">
        {result ? (
          <>
            <p className="font-display text-base font-extrabold text-[#17734A]">{result.mbPerSec.toFixed(1)} MB/s</p>
            <p className="text-sm font-medium text-[#465044]">
              {formatBytes(result.bytes)} · {(result.elapsedMs / 1000).toFixed(2)}s
            </p>
          </>
        ) : (
          <span className="font-semibold text-[#465044]">--</span>
        )}
      </div>
    </div>
  );
}
