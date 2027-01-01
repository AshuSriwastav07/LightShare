import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, ExternalLink, XCircle } from 'lucide-react';
import type { Snapshot } from '../lib/types';
import { formatBytes, formatEta } from '../lib/format';
import { download } from '../lib/download';
import { getFileStyle } from '../lib/fileStyle';
import { recordRecent } from './InfoSections';

const ROUTES = {
  local: { label: 'Local network', style: 'bg-[#17734A] text-white' },
  direct: { label: 'Direct over internet', style: 'bg-[#F5B301] text-[#1F2A1E]' },
  relay: { label: 'Relayed (TURN)', style: 'bg-[#F27BA5] text-[#1F2A1E]' },
} as const;

const CONFETTI = [
  { tx: '-110px', ty: '-72px', rot: '-140deg', color: '#C73A1D', delay: '0ms' },
  { tx: '-74px', ty: '-98px', rot: '95deg', color: '#F5B301', delay: '40ms' },
  { tx: '-34px', ty: '-112px', rot: '-60deg', color: '#17734A', delay: '20ms' },
  { tx: '12px', ty: '-116px', rot: '120deg', color: '#F27BA5', delay: '50ms' },
  { tx: '58px', ty: '-102px', rot: '-110deg', color: '#F5B301', delay: '10ms' },
  { tx: '98px', ty: '-74px', rot: '150deg', color: '#17734A', delay: '45ms' },
  { tx: '120px', ty: '-32px', rot: '-85deg', color: '#C73A1D', delay: '30ms' },
  { tx: '-118px', ty: '-22px', rot: '70deg', color: '#F27BA5', delay: '60ms' },
  { tx: '-88px', ty: '36px', rot: '-125deg', color: '#17734A', delay: '25ms' },
  { tx: '88px', ty: '38px', rot: '105deg', color: '#F5B301', delay: '35ms' },
  { tx: '-42px', ty: '64px', rot: '160deg', color: '#C73A1D', delay: '55ms' },
  { tx: '44px', ty: '62px', rot: '-135deg', color: '#F27BA5', delay: '15ms' },
] as const;

const fmtSpeed = (bytesPerSec: number | null) =>
  bytesPerSec === null ? '--' : `${(bytesPerSec / 1048576).toFixed(1)}`;

const isSharedText = (name: string, size: number) =>
  (name === 'shared-text.txt' || name === 'shared-link.txt') && size <= 256 * 1024;

const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value.trim());

function useCountUp(target: number) {
  const [display, setDisplay] = useState(Math.floor(target));
  const currentRef = useRef(target);

  useEffect(() => {
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || Math.abs(target - currentRef.current) < 0.5) {
      currentRef.current = target;
      setDisplay(Math.floor(target));
      return;
    }
    let raf = 0;
    const step = () => {
      const diff = target - currentRef.current;
      if (Math.abs(diff) < 0.35) {
        currentRef.current = target;
        setDisplay(Math.floor(target));
        return;
      }
      currentRef.current += diff * 0.25;
      setDisplay(Math.floor(currentRef.current));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return display;
}

function SpeedSparkline({ samples, maxSpeed }: { samples: number[]; maxSpeed: number }) {
  if (samples.length < 2) {
    return (
      <div className="flex h-12 items-center justify-center rounded-2xl border border-[#1F2A1E]/15 bg-white text-sm font-medium text-[#465044]">
        Measuring speed curve…
      </div>
    );
  }
  const width = 320;
  const height = 42;
  const peak = Math.max(maxSpeed, ...samples, 1);
  const points = samples.map((v, i) => {
    const x = (i / (samples.length - 1)) * width;
    const y = height - 4 - (v / peak) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = `M ${points.join(' L ')}`;
  const area = `${line} L ${width},${height} L 0,${height} Z`;

  return (
    <div className="overflow-hidden rounded-2xl border border-[#1F2A1E]/15 bg-white px-2 pb-1 pt-1.5">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="h-10 w-full"
        role="img"
        aria-label="Recent transfer speed graph"
      >
        <defs>
          <linearGradient id="warmSpeedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(23,115,74,0.32)" />
            <stop offset="100%" stopColor="rgba(23,115,74,0.04)" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#warmSpeedFill)" />
        <path d={line} fill="none" stroke="#17734A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function DrawnCheck({ size = 'h-5 w-5' }: { size?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={`check-draw ${size}`} aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function TransferView({
  snapshot,
  direction = 'sent',
  onReset,
}: {
  snapshot: Snapshot;
  direction?: 'sent' | 'received';
  onReset: () => void;
}) {
  const { files, total, done, speed, avgSpeed, minSpeed, maxSpeed, speedHistory, eta, phase, route, rttMs, warning, log, error } = snapshot;
  const [copiedLog, setCopiedLog] = useState(false);
  const [copiedTextIdx, setCopiedTextIdx] = useState<number | null>(null);
  const [sharedTexts, setSharedTexts] = useState<Record<number, string>>({});
  const [showConfetti, setShowConfetti] = useState(false);
  const wasCompleted = useRef(false);

  const rawPercent = total ? Math.min(100, (done / total) * 100) : phase === 'completed' ? 100 : 0;
  const shownPercent = useCountUp(rawPercent);
  const routeMeta = route ? ROUTES[route] : null;
  const displaySpeed = phase === 'completed' ? avgSpeed : speed;

  // Pause decorative background animations and blur during active transfers.
  useEffect(() => {
    const active = phase === 'connecting' || phase === 'transferring';
    document.body.dataset.transferring = active ? 'true' : 'false';
    return () => { delete document.body.dataset.transferring; };
  }, [phase]);

  // Confetti, short vibration, and save to device-local recent list on completion.
  useEffect(() => {
    if (phase === 'completed' && !wasCompleted.current) {
      wasCompleted.current = true;
      setShowConfetti(true);
      navigator.vibrate?.([40, 30, 60]);
      recordRecent(
        files.map((f) => ({ name: f.name, size: f.size })),
        direction,
      );
      const timer = setTimeout(() => setShowConfetti(false), 1300);
      return () => clearTimeout(timer);
    }
    if (phase !== 'completed') wasCompleted.current = false;
  }, [phase, files, direction]);

  // Load verified text/link payloads on the receiver for one-tap copying.
  useEffect(() => {
    files.forEach((f) => {
      if (f.url && f.status === 'verified' && isSharedText(f.name, f.size) && sharedTexts[f.index] === undefined) {
        void fetch(f.url)
          .then((r) => r.text())
          .then((content) => setSharedTexts((prev) => ({ ...prev, [f.index]: content })))
          .catch(() => {});
      }
    });
  }, [files, sharedTexts]);

  const copyLog = async () => {
    if (!log?.length) return;
    try {
      await navigator.clipboard.writeText(log.join('\n'));
      setCopiedLog(true);
      setTimeout(() => setCopiedLog(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  const copyTextPayload = async (idx: number, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTextIdx(idx);
      setTimeout(() => setCopiedTextIdx(null), 2000);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="space-y-3.5">
      {warning && (
        <p role="alert" className="card error-shake flex items-start gap-2.5 border-[#F5B301] bg-[#F5B301] p-4 text-sm font-semibold text-[#1F2A1E]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="card error-shake flex items-start gap-2.5 border-[#C73A1D] bg-[#C73A1D] p-4 text-sm font-semibold text-white">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {files.length > 0 && (
        <section className="card relative space-y-4 overflow-hidden">
          {showConfetti && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              {CONFETTI.map((c, idx) => (
                <span
                  key={idx}
                  className="confetti-piece"
                  style={
                    {
                      backgroundColor: c.color,
                      animationDelay: c.delay,
                      '--tx': c.tx,
                      '--ty': c.ty,
                      '--rot': c.rot,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="font-display leading-none tracking-tight text-[#1F2A1E] tabular-nums">
                <span className="text-[48px] font-extrabold sm:text-[54px]">{shownPercent}</span>
                <span className="ml-0.5 text-2xl font-bold">%</span>
              </div>
              {phase === 'completed' && (
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#17734A] text-white">
                  <DrawnCheck size="h-6 w-6" />
                </span>
              )}
            </div>
            <div className="text-right tabular-nums">
              <p className="font-display text-2xl font-extrabold leading-tight text-[#1F2A1E]">
                {fmtSpeed(displaySpeed)} MB/s
              </p>
              <p className="text-sm font-semibold text-[#465044]">
                {phase === 'completed'
                  ? 'All done'
                  : phase === 'transferring' && done > 0 && speed < 16 * 1024
                    ? 'Paused…'
                    : `ETA ${formatEta(eta)}`}
              </p>
            </div>
          </div>

          <div
            role="progressbar"
            aria-valuenow={Math.floor(rawPercent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Overall transfer progress"
            className="h-3.5 overflow-hidden rounded-full bg-[#1F2A1E]/15"
          >
            <div
              className="progress-stripes h-full rounded-full bg-[#17734A] transition-[width] duration-200"
              style={{ width: `${rawPercent}%` }}
            >
              {phase === 'transferring' && <div className="progress-stripes-track" aria-hidden="true" />}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
            <span className="text-[#465044] tabular-nums">
              {formatBytes(done)} of {formatBytes(total)}
            </span>
            {routeMeta && (
              <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-bold ${routeMeta.style}`}>
                <span>{routeMeta.label}</span>
                {rttMs !== undefined && <span className="tabular-nums">· {rttMs} ms</span>}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-[#F5B301] px-2 py-2.5 text-center text-[#1F2A1E]">
              <span className="block text-sm font-bold">Min</span>
              <span className="font-display text-base font-extrabold tabular-nums">{fmtSpeed(minSpeed)}</span>
              <span className="block text-sm font-semibold">MB/s</span>
            </div>
            <div className="rounded-2xl border border-[#1F2A1E]/15 bg-white px-2 py-2.5 text-center text-[#1F2A1E]">
              <span className="block text-sm font-bold text-[#465044]">Avg</span>
              <span className="font-display text-base font-extrabold tabular-nums">
                {fmtSpeed(avgSpeed > 0 ? avgSpeed : null)}
              </span>
              <span className="block text-sm font-semibold text-[#465044]">MB/s</span>
            </div>
            <div className="rounded-2xl bg-[#17734A] px-2 py-2.5 text-center text-white">
              <span className="block text-sm font-bold">Max</span>
              <span className="font-display text-base font-extrabold tabular-nums">
                {fmtSpeed(maxSpeed > 0 ? maxSpeed : null)}
              </span>
              <span className="block text-sm font-semibold">MB/s</span>
            </div>
          </div>

          <SpeedSparkline samples={speedHistory} maxSpeed={maxSpeed} />
        </section>
      )}

      {files.length > 0 && (
        <ul className="space-y-2.5">
          {files.map((f) => {
            const { Icon, bg, fg } = getFileStyle(f.name, f.mimeType);
            const filePct = f.size ? Math.min(100, (f.done / f.size) * 100) : f.status === 'verified' ? 100 : 0;
            const textBody = sharedTexts[f.index];
            return (
              <li key={f.index} className="glass-tile space-y-2.5 p-3.5">
                <div className="flex items-start gap-3">
                  <span className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${bg} ${fg}`}>
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words font-display text-[15px] font-bold leading-snug text-[#1F2A1E]">
                      {f.name}
                    </p>
                    <p className="mt-0.5 text-sm font-medium text-[#465044] tabular-nums">
                      {formatBytes(f.done)} / {formatBytes(f.size)}
                    </p>
                  </div>
                  {f.status === 'verified' && (
                    <span className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-full bg-[#17734A] px-2.5 py-1 text-sm font-bold text-white">
                      <DrawnCheck size="h-4 w-4" />
                      <span>Verified</span>
                    </span>
                  )}
                  {f.status === 'failed' && (
                    <XCircle className="h-6 w-6 shrink-0 text-[#C73A1D]" aria-label="Failed" />
                  )}
                </div>

                {textBody !== undefined && (
                  <div className="space-y-2 rounded-2xl border border-[#1F2A1E]/15 bg-white p-3">
                    <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-[15px] text-[#1F2A1E]">
                      {textBody}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        className="btn-primary flex-1 text-sm"
                        onClick={() => void copyTextPayload(f.index, textBody)}
                      >
                        {copiedTextIdx === f.index ? (
                          <Check className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Copy className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span>{copiedTextIdx === f.index ? 'Copied' : 'Copy text'}</span>
                      </button>
                      {isHttpUrl(textBody) && (
                        <a
                          href={textBody.trim()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-ghost flex-1 text-sm"
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          <span>Open link</span>
                        </a>
                      )}
                    </div>
                  </div>
                )}

                {f.url && textBody === undefined && (
                  <button
                    className="btn-ghost w-full text-sm"
                    onClick={() => download(f.url!, f.name)}
                    aria-label={`Download ${f.name} again`}
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Download again</span>
                  </button>
                )}

                {f.status === 'active' && files.length > 1 && (
                  <div className="h-2 overflow-hidden rounded-full bg-[#1F2A1E]/15">
                    <div
                      className="h-full rounded-full bg-[#17734A] transition-[width] duration-200"
                      style={{ width: `${filePct}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex flex-wrap gap-2.5">
        {log && log.length > 0 && (
          <button className="btn-ghost min-w-[140px] flex-1" onClick={() => void copyLog()}>
            {copiedLog ? <Check className="h-4 w-4 text-[#17734A]" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
            <span>{copiedLog ? 'Copied log' : 'Copy log'}</span>
          </button>
        )}
        <button className="btn-ghost min-w-[140px] flex-1" onClick={onReset}>
          {phase === 'completed' ? 'New transfer' : phase === 'error' ? 'Start over' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}
