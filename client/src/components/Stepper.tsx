import { Laptop, Smartphone } from 'lucide-react';
import type { Phase } from '../lib/types';

const STEPS = [
  { label: 'Ready', color: 'bg-[#F5B301]' },
  { label: 'Connect', color: 'bg-[#C73A1D]' },
  { label: 'Sending', color: 'bg-[#F27BA5]' },
  { label: 'Done', color: 'bg-[#17734A]' },
] as const;

const INDEX: Record<Phase, number> = { waiting: 0, connecting: 1, transferring: 2, completed: 3, error: -1 };

const PARCELS = [
  { color: 'bg-[#F5B301]', delay: '0s' },
  { color: 'bg-[#F27BA5]', delay: '0.7s' },
  { color: 'bg-[#17734A]', delay: '1.4s' },
] as const;

export default function Stepper({ phase }: { phase: Phase }) {
  const now = INDEX[phase];
  const moving = phase === 'connecting' || phase === 'transferring';

  return (
    <div className="card space-y-3 px-4 py-3.5">
      {/* Device endpoints with travelling parcels while connecting/transferring */}
      <div className="flex items-center gap-3 text-[#1F2A1E]" aria-hidden="true">
        <Smartphone className="h-5 w-5 shrink-0 stroke-[2]" />
        <div className="parcel-track relative h-5 flex-1 overflow-hidden">
          <div className="absolute inset-x-0 top-1/2 border-t-2 border-dashed border-[#465044]" />
          {moving &&
            PARCELS.map((p) => (
              <span
                key={p.delay}
                className={`parcel-dot absolute left-0 top-1/2 h-3 w-3 rounded-[4px] ${p.color}`}
                style={{ animationDelay: p.delay }}
              />
            ))}
        </div>
        <Laptop className="h-5 w-5 shrink-0 stroke-[2]" />
      </div>

      {/* Four colored progress segments + crisp 14px labels */}
      <ol className="grid grid-cols-4 gap-1.5 text-center">
        {STEPS.map((step, i) => {
          const filled = now >= i;
          const current = now === i;
          return (
            <li key={step.label} aria-current={current ? 'step' : undefined} className="min-w-0">
              <div
                className={`h-2 w-full rounded-full transition-colors ${
                  filled ? step.color : 'bg-[#1F2A1E]/15'
                }`}
              />
              <span
                className={`mt-1.5 block text-sm leading-tight ${
                  current
                    ? 'font-bold text-[#1F2A1E]'
                    : filled
                      ? 'font-semibold text-[#1F2A1E]'
                      : 'font-medium text-[#465044]'
                }`}
              >
                {step.label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
