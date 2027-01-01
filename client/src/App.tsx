import { useEffect, useState } from 'react';
import { Download, Send, Smartphone } from 'lucide-react';
import SendPanel from './components/SendPanel';
import ReceivePanel from './components/ReceivePanel';
import BenchPanel from './components/BenchPanel';
import { Footer, HowItWorks, RecentTransfers, TipsAndFaq } from './components/InfoSections';
import { parseRoom } from './lib/room';
import { cleanOldFiles } from './lib/storage';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const linkedRoom = parseRoom(location.href);
const isBench = new URLSearchParams(location.search).get('bench') === '1';

function BackdropShapes() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#FFE4BD]">
      {/* Large tomato circle top-right */}
      <div className="drift-shape absolute -right-12 -top-20 h-72 w-72 rounded-full bg-[#C73A1D] sm:-right-8 sm:-top-24 sm:h-[420px] sm:w-[420px]" />
      {/* Bold pink orb behind upper/center glass cards */}
      <div className="drift-shape absolute right-4 top-52 h-48 w-48 rounded-full bg-[#F27BA5] sm:left-[38%] sm:top-44 sm:h-72 sm:w-72" />
      {/* Leaf green arch left edge */}
      <div className="drift-shape absolute -left-20 top-[34%] h-[380px] w-44 rounded-r-[96px] bg-[#17734A] sm:-left-12 sm:top-[30%] sm:h-[520px] sm:w-64" />
      {/* Extra tomato pill bottom-left on wider viewports */}
      <div className="drift-shape hidden rounded-full bg-[#C73A1D] lg:absolute lg:-bottom-20 lg:left-[28%] lg:block lg:h-52 lg:w-52" />
      {/* Marigold tilted rounded block bottom-right */}
      <div className="drift-shape-alt absolute -bottom-16 -right-8 h-64 w-64 rounded-[44px] bg-[#F5B301] sm:-bottom-20 sm:right-[4%] sm:h-80 sm:w-80" />
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState<'send' | 'receive'>(linkedRoom ? 'receive' : 'send');
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    if (linkedRoom) {
      history.replaceState(null, '', isBench ? `${location.pathname}?bench=1` : location.pathname);
    }
    cleanOldFiles();

    const onInstall = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e as InstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);
    window.addEventListener('beforeinstallprompt', onInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const { outcome } = await installEvent.userChoice;
    if (outcome === 'accepted') setInstallEvent(null);
  };

  if (isBench) {
    return (
      <>
        <BackdropShapes />
        <main className="mx-auto min-h-dvh max-w-xl px-4 pb-10 pt-[max(1.25rem,env(safe-area-inset-top))]">
          <header className="enter-up mb-5 flex items-center justify-between gap-3">
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#1F2A1E]">LightShare</h1>
            <span className="glass-pill border-[#F5B301] bg-[#F5B301] text-[#1F2A1E]">Bench</span>
          </header>
          <BenchPanel initialRoom={linkedRoom} />
        </main>
      </>
    );
  }

  return (
    <>
      <BackdropShapes />
      <main className="mx-auto min-h-dvh max-w-[440px] px-3.5 pb-12 pt-[max(1.1rem,env(safe-area-inset-top))] sm:max-w-[520px] sm:px-5 lg:max-w-5xl lg:px-8">
        <header className="enter-up mb-6 flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-[24px] font-extrabold leading-none tracking-tight text-[#1F2A1E] sm:text-[28px]">
            LightShare
          </h1>
          <div className="flex items-center gap-2">
            {installEvent && (
              <button className="btn-ghost min-h-[44px] px-3.5 py-2 text-sm" onClick={() => void installApp()}>
                <Smartphone className="h-4 w-4 text-[#17734A]" aria-hidden="true" />
                <span className="hidden sm:inline">Install app</span>
                <span className="sm:hidden">Install</span>
              </button>
            )}
            <nav aria-label="Transfer mode" className="glass-nav shrink-0">
              {/* Sliding dark active pill */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1 left-1 top-1 w-[calc(50%-4px)] rounded-full bg-[#1F2A1E] transition-transform duration-200 ease-out"
                style={{ transform: tab === 'send' ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)' }}
              />
              {([['send', 'Send', Send], ['receive', 'Receive', Download]] as const).map(([id, label, Icon]) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  aria-pressed={tab === id}
                  className={`relative z-10 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3.5 py-2 font-display text-sm font-bold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1F2A1E] active:scale-[0.97] sm:px-4 ${
                    tab === id ? 'text-white' : 'text-[#1F2A1E]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
          </div>
        </header>

        {/* Two columns on laptop, single column on phone */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,460px)_minmax(0,1fr)] lg:items-start lg:gap-8">
          <div className="enter-up" style={{ animationDelay: '70ms' }}>
            {/* Both stay mounted so switching tabs never kills a running transfer. */}
            <div hidden={tab !== 'send'} className={tab === 'send' ? 'panel-slide-left' : ''}>
              <SendPanel active={tab === 'send'} />
            </div>
            <div hidden={tab !== 'receive'} className={tab === 'receive' ? 'panel-slide-right' : ''}>
              <ReceivePanel active={tab === 'receive'} initialRoom={linkedRoom} />
            </div>
          </div>

          <div className="enter-up space-y-5" style={{ animationDelay: '140ms' }}>
            <HowItWorks />
            <RecentTransfers />
            <TipsAndFaq />
          </div>
        </div>

        <Footer />
      </main>
    </>
  );
}
