import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, FileText, Image, MessageSquareText, Share2, Video, X } from 'lucide-react';
import { useTransfer } from '../hooks/useTransfer';
import { createRoomId } from '../lib/room';
import { formatBytes } from '../lib/format';
import { getFileStyle } from '../lib/fileStyle';
import Stepper from './Stepper';
import TransferView from './TransferView';

const CODE_TILE_STYLES = [
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-white text-[#1F2A1E]',
  'bg-[#F5B301] text-[#1F2A1E]',
  'bg-[#F27BA5] text-[#1F2A1E]',
  'bg-white text-[#1F2A1E]',
] as const;

interface PickedItem {
  id: number;
  file: File;
  removing?: boolean;
}

const isHttpUrl = (value: string) => /^https?:\/\/\S+$/i.test(value.trim());

export default function SendPanel({ active = true }: { active?: boolean }) {
  const [mode, setMode] = useState<'files' | 'text'>('files');
  const [text, setText] = useState('');
  const [items, setItems] = useState<PickedItem[]>([]);
  const nextId = useRef(1);
  const [roomId, setRoomId] = useState('');
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState('');
  const { snapshot, start, reset } = useTransfer();

  const files = items.filter((it) => !it.removing).map((it) => it.file);
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const link = `${location.origin}/?room=${roomId}`;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2200);
  }, []);

  const add = useCallback((list: FileList | File[] | null) => {
    if (!list || list.length === 0) return;
    // Snapshot immediately so later input resets can't clear the live FileList before React runs the updater.
    const arr = Array.from(list).map((f) => {
      if (f.name) return f;
      const ext = f.type.split('/')[1] || 'bin';
      return new File([f], `screenshot-${Date.now()}.${ext}`, { type: f.type });
    });
    const picked = arr.map((file) => ({ id: nextId.current++, file }));
    setItems((old) => [...old, ...picked]);
  }, []);

  // Paste files or screenshots with Ctrl+V while on the Send tab before pairing.
  useEffect(() => {
    if (!active || snapshot) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const pastedFiles = e.clipboardData?.files;
      if (pastedFiles && pastedFiles.length > 0) {
        e.preventDefault();
        setMode('files');
        add(pastedFiles);
        showToast(`Pasted ${pastedFiles.length} ${pastedFiles.length === 1 ? 'file' : 'files'}`);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active, snapshot, add, showToast]);

  const removeItem = (id: number) => {
    setItems((old) => old.map((it) => (it.id === id ? { ...it, removing: true } : it)));
    setTimeout(() => setItems((old) => old.filter((it) => it.id !== id)), 180);
  };

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    setMode('files');
    add(e.dataTransfer.files);
  };

  const pair = (sendList: File[]) => {
    const id = createRoomId();
    setRoomId(id);
    start({ role: 'sender', roomId: id, files: sendList });
  };

  const sendText = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const fileName = isHttpUrl(trimmed) ? 'shared-link.txt' : 'shared-text.txt';
    const noteFile = new File([trimmed], fileName, { type: 'text/plain;charset=utf-8' });
    pair([noteFile]);
  };

  const back = () => {
    if (snapshot?.phase === 'completed') {
      setItems([]);
      setText('');
    }
    reset();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      showToast('Link copied!');
    } catch {
      showToast('Copy failed. Type the code instead.');
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: 'LightShare transfer', text: `Open to receive (${roomId})`, url: link });
    } catch {
      // user cancelled share sheet
    }
  };

  if (snapshot) {
    return (
      <div className="space-y-4">
        <Stepper phase={snapshot.phase} />
        {snapshot.phase === 'waiting' ? (
          <div className="card qr-card-flip relative overflow-hidden px-4 py-6 text-center sm:px-6">
            <h2 className="font-display text-2xl font-extrabold text-[#1F2A1E]">Scan to receive</h2>

            {/* QR code stays completely still, dark on pure white, with clear quiet margin */}
            <div className="mx-auto mt-4 inline-block rounded-[22px] bg-white p-4 shadow-[0_8px_24px_rgba(31,42,30,0.1)]">
              <QRCodeSVG value={link} size={216} level="M" marginSize={3} fgColor="#1F2A1E" bgColor="#FFFFFF" />
            </div>

            <div className="relative my-5 flex items-center" aria-hidden="true">
              <span className="absolute -left-7 h-6 w-6 rounded-full bg-[#FFE4BD]" />
              <div className="w-full border-t-2 border-dashed border-[#465044]" />
              <span className="absolute -right-7 h-6 w-6 rounded-full bg-[#FFE4BD]" />
            </div>

            <p className="text-sm font-medium text-[#465044]">Or type this code on the other device</p>
            <div
              className="mt-3 flex items-center justify-center gap-1.5 sm:gap-2"
              aria-label={`Pairing code ${roomId.split('').join(' ')}`}
            >
              {roomId.split('').map((ch, i) => (
                <span
                  key={`${ch}-${i}`}
                  style={{ animationDelay: `${160 + i * 65}ms` }}
                  className={`code-letter-in flex h-12 w-10 items-center justify-center rounded-xl border-2 border-[#1F2A1E] font-display text-xl font-extrabold shadow-sm sm:w-11 ${CODE_TILE_STYLES[i % CODE_TILE_STYLES.length]}`}
                >
                  {ch}
                </span>
              ))}
            </div>

            <div className="mt-5 space-y-2.5">
              <div className={canShare ? 'grid grid-cols-2 gap-2.5' : ''}>
                <button className="btn-primary w-full" onClick={() => void copy()}>
                  <Copy className="h-4 w-4" aria-hidden="true" /> Copy link
                </button>
                {canShare && (
                  <button className="btn-ghost w-full" onClick={() => void share()}>
                    <Share2 className="h-4 w-4" aria-hidden="true" /> Share
                  </button>
                )}
              </div>
              <button className="btn-ghost w-full" onClick={reset}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <TransferView snapshot={snapshot} direction="sent" onReset={back} />
        )}
        {toast && (
          <div
            role="status"
            className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-[#17734A] px-5 py-3 text-sm font-bold text-white shadow-lg"
          >
            <Check className="h-4 w-4" aria-hidden="true" /> {toast}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Mode switch: Files vs Text / Link */}
      <div className="glass-nav grid w-full grid-cols-2" role="tablist" aria-label="Send type">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-1 left-1 top-1 w-[calc(50%-4px)] rounded-full bg-[#1F2A1E] transition-transform duration-200 ease-out"
          style={{ transform: mode === 'files' ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)' }}
        />
        <button
          role="tab"
          aria-selected={mode === 'files'}
          onClick={() => setMode('files')}
          className={`relative z-10 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full font-display text-sm font-bold transition-colors ${
            mode === 'files' ? 'text-white' : 'text-[#1F2A1E]'
          }`}
        >
          <FileText className="h-4 w-4" aria-hidden="true" /> Files
        </button>
        <button
          role="tab"
          aria-selected={mode === 'text'}
          onClick={() => setMode('text')}
          className={`relative z-10 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full font-display text-sm font-bold transition-colors ${
            mode === 'text' ? 'text-white' : 'text-[#1F2A1E]'
          }`}
        >
          <MessageSquareText className="h-4 w-4" aria-hidden="true" /> Text / Link
        </button>
      </div>

      {mode === 'files' ? (
        <div className="panel-slide-left space-y-4">
          <label
            data-dragging={dragging}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={`dropzone-fan card flex cursor-pointer flex-col items-center text-center transition-colors focus-within:ring-2 focus-within:ring-[#1F2A1E] ${
              items.length === 0 ? 'gap-5 px-5 py-11' : 'gap-1 px-5 py-6'
            } ${dragging ? 'border-[#C73A1D] bg-white' : ''}`}
          >
            {items.length === 0 ? (
              <>
                <div className="relative flex h-28 w-44 items-center justify-center" aria-hidden="true">
                  <span className="fan-left absolute left-3">
                    <span className="float-a flex h-20 w-16 items-center justify-center rounded-2xl bg-[#F27BA5] shadow-[0_8px_18px_rgba(31,42,30,0.16)]">
                      <Image className="h-7 w-7 text-[#1F2A1E]" />
                    </span>
                  </span>
                  <span className="fan-right absolute right-3">
                    <span className="float-c flex h-20 w-16 items-center justify-center rounded-2xl bg-[#17734A] shadow-[0_8px_18px_rgba(31,42,30,0.16)]">
                      <FileText className="h-7 w-7 text-white" />
                    </span>
                  </span>
                  <span className="fan-center relative z-10">
                    <span className="float-b flex h-24 w-20 items-center justify-center rounded-2xl bg-[#F5B301] shadow-[0_10px_22px_rgba(31,42,30,0.2)]">
                      <Video className="h-8 w-8 text-[#1F2A1E]" />
                    </span>
                  </span>
                </div>
                <div className="space-y-1.5">
                  <span className="block font-display text-2xl font-extrabold tracking-tight text-[#1F2A1E]">
                    What are you sending?
                  </span>
                  <span className="block text-[15px] font-medium text-[#465044]">
                    Tap, drop files, or press Ctrl+V to paste
                  </span>
                </div>
              </>
            ) : (
              <>
                <span className="font-display text-xl font-extrabold text-[#1F2A1E]">Add more files</span>
                <span className="text-sm font-medium text-[#465044]">Tap, drop, or press Ctrl+V</span>
              </>
            )}
            <input
              type="file"
              multiple
              className="sr-only"
              onClick={(e) => { e.currentTarget.value = ''; }}
              onChange={(e) => add(e.currentTarget.files)}
            />
          </label>

          {items.length > 0 && (
            <>
              <ul className="space-y-2.5">
                {items.map(({ id, file: f, removing }) => {
                  const { Icon, bg, fg } = getFileStyle(f.name, f.type);
                  return (
                    <li
                      key={id}
                      className={`glass-tile flex items-center gap-3 p-3 ${removing ? 'file-slide-out' : 'file-pop-in'}`}
                    >
                      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${bg} ${fg}`}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words font-display text-[15px] font-bold leading-snug text-[#1F2A1E]">
                          {f.name}
                        </p>
                        <p className="text-sm font-medium text-[#465044] tabular-nums">{formatBytes(f.size)}</p>
                      </div>
                      <button
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#1F2A1E] transition-[transform,background-color] hover:bg-[#1F2A1E]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2A1E] active:scale-[0.94]"
                        aria-label={`Remove ${f.name}`}
                        onClick={() => removeItem(id)}
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              <button className="btn-primary w-full" onClick={() => pair(files)} disabled={files.length === 0}>
                Create QR code for {files.length} {files.length === 1 ? 'file' : 'files'}, {formatBytes(total)}
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="card panel-slide-right space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-extrabold text-[#1F2A1E]">Send text or a link</h2>
            <p className="text-sm font-medium text-[#465044]">
              Sent directly between devices with a one-tap Copy button on the receiver.
            </p>
          </div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            placeholder="Paste a link, note, or snippet here…"
            aria-label="Text or link to send"
            className="w-full resize-y rounded-2xl border-2 border-[#1F2A1E] bg-white p-3.5 text-[15px] text-[#1F2A1E] placeholder:text-[#465044] focus:outline-none focus:ring-2 focus:ring-[#1F2A1E] focus:ring-offset-2 focus:ring-offset-[#FFE4BD]"
          />
          <button className="btn-primary w-full" disabled={!text.trim()} onClick={sendText}>
            Create QR code to send text
          </button>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-[#17734A] px-5 py-3 text-sm font-bold text-white shadow-lg"
        >
          <Check className="h-4 w-4" aria-hidden="true" /> {toast}
        </div>
      )}
    </div>
  );
}
