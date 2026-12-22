// One status look for the whole page: a coloured dot with its label beside it (never colour alone).
//   green  = Done / Available / Complete
//   yellow = In progress / Partial / Needs attention
//   red    = Not done / Not available / Missing / Failed
//   neutral = idle only
// Same dot as the header's status light (status-light.tsx); the pulse runs only while something is
// really running and is switched off for people who ask for reduced motion.
import type { ReactNode } from 'react';
import { cn } from 'cn';

export type Tone = 'green' | 'yellow' | 'red' | 'neutral';

const DOT: Record<Tone, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
  neutral: 'bg-muted-foreground/50',
};
const PING: Record<Tone, string> = {
  green: 'bg-emerald-400',
  yellow: 'bg-amber-400',
  red: 'bg-red-400',
  neutral: 'bg-muted-foreground/40',
};

// Tinted box (border + background) and text colour per tone. Neutral keeps the plain bordered box.
export const TONE_BOX: Record<Tone, string> = {
  green: 'border-emerald-500/40 bg-emerald-500/10',
  yellow: 'border-amber-500/40 bg-amber-500/10',
  red: 'border-red-500/40 bg-red-500/10',
  neutral: '',
};
export const TONE_TEXT: Record<Tone, string> = {
  green: 'text-emerald-700 dark:text-emerald-400',
  yellow: 'text-amber-700 dark:text-amber-400',
  red: 'text-red-700 dark:text-red-400',
  neutral: 'text-muted-foreground',
};
export const TONE_BAR: Record<Tone, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
  neutral: 'bg-primary',
};

// x of total: all = green, some = yellow, none = red; nothing to count yet = neutral.
export function toneFor(x: number, total: number): Tone {
  if (!total) return 'neutral';
  if (x >= total) return 'green';
  return x > 0 ? 'yellow' : 'red';
}

export function StatusDot({ tone, pulse = false, className }: { tone: Tone; pulse?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn('relative flex size-2.5 shrink-0', className)}>
      {pulse && <span className={cn('absolute inline-flex size-full rounded-full opacity-60 motion-safe:animate-ping', PING[tone])} />}
      <span className={cn('relative inline-flex size-2.5 rounded-full', DOT[tone])} />
    </span>
  );
}

export function StatusTag({ tone, pulse, children, className }: { tone: Tone; pulse?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs font-medium', TONE_TEXT[tone], className)}>
      <StatusDot tone={tone} pulse={pulse} />
      <span>{children}</span>
    </span>
  );
}

// A thin bar in the Monthly Strategy style, coloured by its tone.
export function ToneBar({ value, total, tone, label }: { value: number; total: number; tone: Tone; label: string }) {
  const pct = total ? Math.min(100, Math.round((value / total) * 100)) : 0;
  return (
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={total}>
      <div className={cn('h-full rounded-full transition-all', TONE_BAR[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function StatusLegend({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', className)} aria-label="What the colours mean">
      <StatusTag tone="green">Done / Available</StatusTag>
      <StatusTag tone="yellow">In progress / Partial</StatusTag>
      <StatusTag tone="red">Not done / Missing</StatusTag>
    </div>
  );
}
