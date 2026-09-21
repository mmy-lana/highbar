import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils/cn';

export type NumericTone = 'default' | 'muted' | 'cyan' | 'amber' | 'violet' | 'emerald' | 'crimson';

export type NumericSize = 'sm' | 'md' | 'lg' | 'xl' | 'display';

export interface TabularNumericDisplayProps {
  readonly value: number;
  /** Decimal places to render; 0 hides the fractional part entirely. */
  readonly fractionDigits?: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly tone?: NumericTone;
  readonly size?: NumericSize;
  /** Flashes the value when it changes, for live counters. */
  readonly flashOnChange?: boolean;
  /** Announces changes to assistive technology (`aria-live="polite"`). */
  readonly live?: boolean;
  readonly ariaLabel?: string;
  readonly title?: string;
  readonly className?: string;
}

const TONE_CLASSES: Readonly<Record<NumericTone, string>> = {
  default: 'text-white',
  muted: 'text-text-muted',
  cyan: 'text-accent-cyan',
  amber: 'text-accent-amber',
  violet: 'text-accent-violet',
  emerald: 'text-accent-emerald',
  crimson: 'text-accent-crimson',
};

const SIZE_CLASSES: Readonly<Record<NumericSize, string>> = {
  sm: 'text-xs',
  md: 'text-sm',
  lg: 'text-lg',
  xl: 'text-2xl',
  display: 'text-3xl sm:text-4xl',
};

/** Clamps the requested precision into the range `toLocaleString` accepts. */
function normalizeDigits(fractionDigits: number): number {
  if (!Number.isFinite(fractionDigits)) {
    return 0;
  }
  return Math.min(Math.max(Math.trunc(fractionDigits), 0), 4);
}

export const TabularNumericDisplay: React.FC<TabularNumericDisplayProps> = ({
  value,
  fractionDigits = 0,
  prefix,
  suffix,
  tone = 'default',
  size = 'md',
  flashOnChange = false,
  live = false,
  ariaLabel,
  title,
  className,
}) => {
  const digits = normalizeDigits(fractionDigits);
  const safeValue = Number.isFinite(value) ? value : 0;
  const formatted = safeValue.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

  const previousValue = useRef<number>(safeValue);
  const [flashToken, setFlashToken] = useState<number>(0);

  useEffect(() => {
    if (!flashOnChange) {
      previousValue.current = safeValue;
      return;
    }
    if (previousValue.current !== safeValue) {
      previousValue.current = safeValue;
      setFlashToken((token) => token + 1);
    }
  }, [flashOnChange, safeValue]);

  return (
    <span
      key={flashToken}
      className={cn(
        'inline-flex items-baseline font-mono font-black tabular-nums tracking-tight',
        SIZE_CLASSES[size],
        TONE_CLASSES[tone],
        flashOnChange && flashToken > 0 && 'animate-highbar-flash',
        className,
      )}
      title={title}
      aria-label={ariaLabel}
      aria-live={live ? 'polite' : undefined}
      aria-atomic={live ? true : undefined}
    >
      {prefix !== undefined && <span className="mr-0.5">{prefix}</span>}
      {formatted}
      {suffix !== undefined && <span className="ml-0.5">{suffix}</span>}
    </span>
  );
};
