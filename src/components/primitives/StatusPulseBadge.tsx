import React from 'react';
import { cn } from '../../lib/utils/cn';

export type StatusPulseTone = 'live' | 'simulated' | 'warning' | 'critical' | 'offline' | 'closed';

export type StatusPulseSize = 'sm' | 'md';

export interface StatusPulseBadgeProps {
  readonly label: string;
  readonly tone?: StatusPulseTone;
  /** Secondary line rendered next to the label on wider viewports. */
  readonly detail?: string;
  /** Animates the indicator dot; always disabled under reduced motion by CSS. */
  readonly isPulsing?: boolean;
  readonly size?: StatusPulseSize;
  readonly className?: string;
}

interface ToneStyle {
  readonly dot: string;
  readonly frame: string;
  readonly text: string;
}

const TONE_STYLES: Readonly<Record<StatusPulseTone, ToneStyle>> = {
  live: {
    dot: 'bg-accent-emerald',
    frame: 'border-accent-emerald bg-accent-emerald/10',
    text: 'text-accent-emerald',
  },
  simulated: {
    dot: 'bg-accent-amber',
    frame: 'border-accent-amber bg-accent-amber/10',
    text: 'text-accent-amber',
  },
  warning: {
    dot: 'bg-accent-amber',
    frame: 'border-accent-amber bg-accent-amber/10',
    text: 'text-accent-amber',
  },
  critical: {
    dot: 'bg-accent-crimson',
    frame: 'border-accent-crimson bg-accent-crimson/10',
    text: 'text-accent-crimson',
  },
  offline: {
    dot: 'bg-text-muted',
    frame: 'border-border-high bg-surface-track',
    text: 'text-text-muted',
  },
  closed: {
    dot: 'bg-accent-crimson',
    frame: 'border-accent-crimson bg-accent-crimson/10',
    text: 'text-accent-crimson',
  },
};

const SIZE_CLASSES: Readonly<Record<StatusPulseSize, string>> = {
  sm: 'min-h-[32px] gap-2 px-2 py-1 text-[10px]',
  md: 'min-h-[36px] gap-2.5 px-2.5 py-1.5 text-[11px]',
};

/**
 * Engine/status indicator: a pulsing dot plus an uppercase monospace label.
 * The dot is decorative, so the full state is always carried by the text.
 */
export const StatusPulseBadge: React.FC<StatusPulseBadgeProps> = ({
  label,
  tone = 'live',
  detail,
  isPulsing = true,
  size = 'md',
  className,
}) => {
  const style = TONE_STYLES[tone];

  return (
    <span
      role="status"
      className={cn(
        'inline-flex items-center rounded-none border',
        SIZE_CLASSES[size],
        style.frame,
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'inline-block h-2.5 w-2.5 shrink-0 rounded-none',
          style.dot,
          isPulsing && 'animate-highbar-pulse',
        )}
      />
      <span className={cn('font-mono font-bold uppercase tracking-[0.16em]', style.text)}>
        {label}
      </span>
      {detail !== undefined && (
        <span className="hidden font-mono text-[10px] normal-case tracking-normal text-text-muted sm:inline">
          {detail}
        </span>
      )}
    </span>
  );
};
