import React from 'react';
import { cn } from '../../lib/utils/cn';
import { TabularNumericDisplay, type NumericSize, type NumericTone } from './TabularNumericDisplay';

export interface MetricPillProps {
  readonly label: string;
  readonly value: number | string;
  readonly tone?: NumericTone;
  readonly fractionDigits?: number;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly size?: NumericSize;
  readonly hint?: string;
  readonly flashOnChange?: boolean;
  readonly live?: boolean;
  readonly className?: string;
}

/**
 * Compact label + value readout used across the dashboard header, chart legend
 * and analytics grid. Values always render in tabular monospace so digits do
 * not jitter while live counts tick up.
 */
export const MetricPill: React.FC<MetricPillProps> = ({
  label,
  value,
  tone = 'default',
  fractionDigits = 0,
  prefix,
  suffix,
  size = 'md',
  hint,
  flashOnChange = false,
  live = false,
  className,
}) => {
  const isNumeric = typeof value === 'number';

  return (
    <div
      className={cn(
        'inline-flex min-h-[48px] flex-col justify-center gap-0.5 border-2 border-border-high bg-surface-midnight px-3 py-2',
        className,
      )}
    >
      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-text-muted">
        {label}
      </span>

      {isNumeric ? (
        <TabularNumericDisplay
          value={value}
          fractionDigits={fractionDigits}
          prefix={prefix}
          suffix={suffix}
          tone={tone}
          size={size}
          flashOnChange={flashOnChange}
          live={live}
          ariaLabel={`${label}: ${value}`}
        />
      ) : (
        <span
          className={cn(
            'font-mono font-black tabular-nums tracking-tight',
            size === 'display' ? 'text-3xl sm:text-4xl' : size === 'xl' ? 'text-2xl' : 'text-sm',
            tone === 'muted' ? 'text-text-muted' : 'text-white',
          )}
        >
          {value}
        </span>
      )}

      {hint !== undefined && <span className="font-mono text-[10px] text-text-muted">{hint}</span>}
    </div>
  );
};
