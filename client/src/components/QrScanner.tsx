import { useEffect, useRef, useState } from 'react';
import { Flashlight, SwitchCamera } from 'lucide-react';
import { parseRoom } from '../lib/room';

type Decode = (video: HTMLVideoElement) => Promise<string | undefined>;

/** Hardware BarcodeDetector where available; ZXing (lazy-loaded) everywhere else. */
async function createDecoder(): Promise<Decode> {
  const Native = (window as any).BarcodeDetector;
  if (Native && (await Native.getSupportedFormats?.())?.includes('qr_code')) {
    const detector = new Native({ formats: ['qr_code'] });
    return async (video) => (await detector.detect(video))[0]?.rawValue;
  }
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  const reader = new BrowserQRCodeReader();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (video) => {
    const scale = Math.min(1, 800 / video.videoWidth);
    canvas.width = video.videoWidth * scale;
    canvas.height = video.videoHeight * scale;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    try { return reader.decodeFromCanvas(canvas).getText(); } catch { return undefined; }
  };
}

export default function QrScanner({ onRoom }: { onRoom: (id: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>();
  const [torchable, setTorchable] = useState(false);
  const [torch, setTorch] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };

    (async () => {
      setError('');
      setTorch(false);
      setTorchable(false);
      if (!navigator.mediaDevices?.getUserMedia) {
        return setError('Camera needs HTTPS. Use the code below instead.');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (stopped) return stop();
      const track = stream.getVideoTracks()[0];
      trackRef.current = track;
      const video = videoRef.current!;
      video.srcObject = stream;
      await video.play();
      setTorchable(!!(track.getCapabilities?.() as any)?.torch);
      setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput'));
      const decode = await createDecoder();

      const tick = async () => {
        if (stopped) return;
        const text = video.videoWidth ? await decode(video).catch(() => undefined) : undefined;
        if (stopped) return;
        const room = text ? parseRoom(text) : null;
        if (room) {
          stop();
          navigator.vibrate?.(60);
          onRoom(room);
          return;
        }
        timer = setTimeout(tick, 80);
      };
      tick();
    })().catch(() => {
      if (!stopped) setError('Camera unavailable. Allow camera access, or use the code below.');
    });

    return stop;
  }, [deviceId, onRoom]);

  const flip = () => {
    const now = trackRef.current?.getSettings().deviceId;
    const index = cameras.findIndex((c) => c.deviceId === now);
    setDeviceId(cameras[(index + 1) % cameras.length].deviceId);
  };

  const toggleTorch = async () => {
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: !torch } as any] });
      setTorch(!torch);
    } catch { setTorchable(false); }
  };

  if (error) {
    return (
      <p role="alert" className="card error-shake border-[#F5B301] bg-[#F5B301] text-sm font-semibold text-[#1F2A1E]">
        {error}
      </p>
    );
  }

  return (
    <div className="relative aspect-square overflow-hidden rounded-[26px] border-2 border-white bg-[#1F2A1E] shadow-[0_14px_36px_rgba(31,42,30,0.16)]">
      <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
      <div className="scan-frame pointer-events-none absolute inset-[14%] overflow-hidden rounded-2xl border-2 border-[#F5B301] shadow-[0_0_0_999px_rgba(31,42,30,0.5)]">
        <div className="scanline absolute inset-x-2 top-0 h-1 rounded-full bg-[#F5B301]" />
      </div>
      <div className="absolute bottom-3 right-3 flex gap-2">
        {torchable && (
          <button
            className="btn min-h-[44px] w-11 rounded-full bg-[#1F2A1E] p-0 text-white"
            onClick={toggleTorch}
            aria-pressed={torch}
            aria-label="Toggle flashlight"
          >
            <Flashlight className={`h-5 w-5 ${torch ? 'text-[#F5B301]' : ''}`} aria-hidden="true" />
          </button>
        )}
        {cameras.length > 1 && (
          <button
            className="btn min-h-[44px] w-11 rounded-full bg-[#1F2A1E] p-0 text-white"
            onClick={flip}
            aria-label="Switch camera"
          >
            <SwitchCamera className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
