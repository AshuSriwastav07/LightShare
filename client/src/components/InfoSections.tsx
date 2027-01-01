import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock, FileUp, Laptop, QrCode, ShieldCheck, Smartphone, Trash2, Wifi } from 'lucide-react';
import { formatBytes } from '../lib/format';
import { getFileStyle } from '../lib/fileStyle';

const HISTORY_KEY = 'lightshare.recent.v1';

export interface RecentItem {
  id: string;
  name: string;
  size: number;
  direction: 'sent' | 'received';
  date: string;
}

export function loadRecent(): RecentItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as RecentItem[]) : [];
  } catch {
    return [];
  }
}

export function recordRecent(entries: Array<{ name: string; size: number }>, direction: 'sent' | 'received') {
  try {
    const now = new Date().toISOString();
    const added: RecentItem[] = entries.map((e, i) => ({
      id: `${Date.now()}-${i}-${e.name}`,
      name: e.name,
      size: e.size,
      direction,
      date: now,
    }));
    const next = [...added, ...loadRecent()].slice(0, 15);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('lightshare:recent'));
  } catch {
    // storage unavailable
  }
}

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { threshold: 0.1 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return { ref, cls: `reveal ${visible ? 'is-visible' : ''}` };
}

export function HowItWorks() {
  const { ref, cls } = useReveal<HTMLElement>();
  return (
    <section ref={ref} className={`card space-y-4 ${cls}`}>
      <h2 className="font-display text-xl font-extrabold text-[#1F2A1E]">How it works</h2>
      <ol className="space-y-3">
        <li className="flex items-center gap-3.5 rounded-2xl border border-white bg-white p-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F5B301] text-[#1F2A1E]">
            <FileUp className="h-6 w-6 float-b" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-[15px] font-bold text-[#1F2A1E]">1. Pick files or text</p>
            <p className="text-sm text-[#465044]">Choose files, paste a screenshot, or type a link.</p>
          </div>
        </li>
        <li className="flex items-center gap-3.5 rounded-2xl border border-white bg-white p-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#F27BA5] text-[#1F2A1E]">
            <QrCode className="h-6 w-6 mini-pulse" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-[15px] font-bold text-[#1F2A1E]">2. Scan or enter code</p>
            <p className="text-sm text-[#465044]">Pair your second device with the QR or 6-letter code.</p>
          </div>
        </li>
        <li className="flex items-center gap-3.5 rounded-2xl border border-white bg-white p-3">
          <span className="relative flex h-12 w-20 shrink-0 items-center justify-between rounded-2xl bg-[#17734A] px-2 text-white">
            <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="mini-parcel absolute left-5 top-1/2 h-2.5 w-2.5 rounded-[3px] bg-[#F5B301]" aria-hidden="true" />
            <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-[15px] font-bold text-[#1F2A1E]">3. Direct transfer</p>
            <p className="text-sm text-[#465044]">Bytes go straight device-to-device with SHA-256 checks.</p>
          </div>
        </li>
      </ol>
    </section>
  );
}

export function RecentTransfers() {
  const { ref, cls } = useReveal<HTMLElement>();
  const [items, setItems] = useState<RecentItem[]>(() => loadRecent());

  useEffect(() => {
    const sync = () => setItems(loadRecent());
    window.addEventListener('lightshare:recent', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('lightshare:recent', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  if (items.length === 0) return null;

  const clear = () => {
    localStorage.removeItem(HISTORY_KEY);
    setItems([]);
  };

  return (
    <section ref={ref} className={`card space-y-3 ${cls}`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-xl font-extrabold text-[#1F2A1E]">
          <Clock className="h-5 w-5 text-[#17734A]" aria-hidden="true" />
          Recent transfers
        </h2>
        <button
          onClick={clear}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-bold text-[#465044] hover:bg-white hover:text-[#1F2A1E]"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" /> Clear
        </button>
      </div>
      <p className="text-sm text-[#465044]">Stored on this device only (names, sizes, and date).</p>
      <ul className="space-y-2">
        {items.slice(0, 6).map((item) => {
          const { Icon, bg, fg } = getFileStyle(item.name);
          const dateStr = new Date(item.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
          return (
            <li key={item.id} className="flex items-center gap-3 rounded-2xl border border-white bg-white p-3">
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${bg} ${fg}`}>
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 break-words font-display text-sm font-bold leading-snug text-[#1F2A1E]">
                  {item.name}
                </p>
                <p className="text-sm text-[#465044] tabular-nums">
                  {formatBytes(item.size)} · {item.direction === 'sent' ? 'Sent' : 'Received'} · {dateStr}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const FAQS = [
  {
    q: 'Are my files uploaded to a server?',
    a: 'No. The signaling server only pairs your two devices with a 6-character code. File bytes travel directly over an encrypted WebRTC connection.',
  },
  {
    q: 'Why do both devices need the same Wi-Fi?',
    a: 'Being on the same Wi-Fi or hotspot lets devices connect over your local network without using internet data. Public or office Wi-Fi sometimes blocks device-to-device traffic — a phone hotspot avoids that.',
  },
  {
    q: 'How can I get better transfer speeds?',
    a: 'Use a 5 GHz Wi-Fi network or hotspot instead of 2.4 GHz, keep both devices close to the router, and leave both screens awake with LightShare open in the foreground.',
  },
  {
    q: 'How does integrity checking work?',
    a: 'LightShare computes a SHA-256 hash on the sender and receiver and compares them before marking each file Verified.',
  },
] as const;

export function TipsAndFaq() {
  const { ref, cls } = useReveal<HTMLElement>();
  return (
    <section ref={ref} className={`card space-y-3.5 ${cls}`}>
      <h2 className="flex items-center gap-2 font-display text-xl font-extrabold text-[#1F2A1E]">
        <Wifi className="h-5 w-5 text-[#C73A1D]" aria-hidden="true" />
        Speed tips & FAQ
      </h2>
      <div className="space-y-2">
        {FAQS.map((item) => (
          <details
            key={item.q}
            className="group rounded-2xl border border-white bg-white px-4 py-3 text-sm text-[#1F2A1E]"
          >
            <summary className="flex min-h-[32px] cursor-pointer list-none items-center justify-between gap-3 font-display text-[15px] font-bold">
              <span>{item.q}</span>
              <ChevronDown
                className="h-5 w-5 shrink-0 text-[#465044] transition-transform duration-200 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <p className="mt-2.5 leading-relaxed text-[#465044]">{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Footer() {
  const { ref, cls } = useReveal<HTMLElement>();
  return (
    <footer
      ref={ref}
      className={`card mt-6 flex flex-col items-center justify-between gap-3 py-4 text-center text-sm text-[#465044] sm:flex-row sm:text-left ${cls}`}
    >
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 shrink-0 text-[#17734A]" aria-hidden="true" />
        <span className="font-semibold text-[#1F2A1E]">LightShare</span>
        <span>· Direct encrypted transfer</span>
      </div>
      <a
        href="?bench=1"
        className="inline-flex min-h-[44px] items-center rounded-full px-3 font-bold text-[#1F2A1E] underline hover:bg-white"
      >
        Diagnostics
      </a>
    </footer>
  );
}

