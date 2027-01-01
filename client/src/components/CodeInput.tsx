import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { parseRoom } from '../lib/room';

const clean = (s: string) => s.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '');

const FILLED_TINTS = [
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-[#17734A] text-white',
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-[#17734A] text-white',
] as const;

export default function CodeInput({ onRoom }: { onRoom: (id: string) => void }) {
  const [chars, setChars] = useState<string[]>(Array(6).fill(''));
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const code = chars.join('');

  const fill = (from: number, text: string) => {
    const next = [...chars];
    const typed = text.slice(0, 6 - from);
    for (let i = 0; i < typed.length; i++) next[from + i] = typed[i];
    setChars(next);
    boxes.current[Math.min(5, from + typed.length)]?.focus();
  };

  const paste = (e: ClipboardEvent) => {
    e.preventDefault();
    const text = e.clipboardData.getData('text');
    const room = parseRoom(text);
    if (room) { setChars(room.split('')); onRoom(room); }
    else fill(0, clean(text));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const room = parseRoom(code);
    if (room) onRoom(room);
  };

  return (
    <form onSubmit={submit} className="card space-y-4">
      <p className="text-center text-sm font-semibold text-[#465044]">Or enter the 6-character code</p>
      <div className="grid grid-cols-6 gap-1.5 sm:gap-2" onPaste={paste}>
        {chars.map((c, i) => (
          <input
            key={i}
            ref={(el) => { boxes.current[i] = el; }}
            value={c}
            placeholder="•"
            aria-label={`Code character ${i + 1}`}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            className={`min-h-[50px] w-full rounded-xl border-2 border-[#1F2A1E] text-center font-display text-xl font-extrabold uppercase transition-[transform,background-color] duration-150 placeholder:text-[#465044] focus:scale-[1.04] focus:outline-none focus:ring-2 focus:ring-[#1F2A1E] focus:ring-offset-2 focus:ring-offset-[#FFE4BD] ${
              c ? `${FILLED_TINTS[i % FILLED_TINTS.length]} code-box-filled` : 'bg-white text-[#1F2A1E]'
            }`}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const raw = e.target.value;
              if (!raw) return setChars(chars.map((v, n) => (n === i ? '' : v)));
              const typed = clean(raw.length === 2 && c ? raw.replace(c, '') : raw);
              if (typed) fill(i, typed);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !c && i > 0) boxes.current[i - 1]?.focus();
            }}
          />
        ))}
      </div>
      <button className="btn-primary w-full" disabled={code.length !== 6}>Connect</button>
    </form>
  );
}
