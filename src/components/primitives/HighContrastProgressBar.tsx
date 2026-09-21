import React from 'react';
import { cn } from '../../lib/utils/cn';
import { formatPercentage } from '../../lib/utils/hareNiemeyer';
import { ensureColorToken, pickReadableForeground } from '../../lib/utils/colorContrast';

export type ProgressBarSize = 'sm' | 'md' | 'lg';

export interface HighContrastProgressBarProps {
  /** Percentage in the range 0-100; values outside the range are clamped. */
  readonly percentage: number;
  readonly colorToken: string;
  readonly isLeading: boolean;
  readonly ariaLabel: string;
  /** Overrides the badge copy; defaults to the formatted percentage. */
  readonly badgeLabel?: string;
  readonly showBadge?: boolean;
  readonly size?: ProgressBarSize;
  readonly className?: string;
}

const TRACK_HEIGHT: Readonly<Record<ProgressBarSize, string>> = {
  sm: 'h-5',
  md: 'h-7',
  lg: 'h-9',
};

/** Below this width the inner badge would overflow its own fill. */
const BADGE_MIN_PERCENTAGE = 14;

/**
 * Dual-layer high-contrast bar: an inactive track with a 1.5px structural
 * outline, a sharp-cut foreground fill in the option's accent colour, and an
 * inner numeric badge whose text colour is picked by measured WCAG contrast
 * against that fill (never a hardcoded black or white).
 */
export const HighContrastProgressBar: React.FC<HighContrastProgressBarProps> = ({
  percentage,
  colorToken,
  isLeading,
  ariaLabel,
  badgeLabel,
  showBadge = true,
  size = 'md',
  className,
}) => {
  const safePercentage = Math.min(Math.max(Number.isFinite(percentage) ? percentage : 0, 0), 100);
  const token = ensureColorToken(colorToken, 0);
  const badgeForeground = pickReadableForeground(token);
  const showInnerBadge = showBadge && safePercentage >= BADGE_MIN_PERCENTAGE;
  const badgeText = badgeLabel ?? `${formatPercentage(safePercentage, 1)}%`;

  return (
    <div
      role="progressbar"
      aria-valuenow={Number(safePercentage.toFixed(1))}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={badgeText}
      aria-label={ariaLabel}
      className={cn(
        'relative w-full overflow-hidden rounded-none border-[1.5px] border-border-high bg-surface-track',
        TRACK_HEIGHT[size],
        className,
      )}
    >
      <div
        className="flex h-full items-center justify-end pr-2 transition-[width] duration-500 ease-out"
        style={{ width: `${safePercentage}%`, backgroundColor: token }}
      >
        {showInnerBadge && (
          <span
            className="font-mono text-[11px] font-black tabular-nums tracking-tight"
            style={{ color: badgeForeground }}
          >
            {badgeText}
          </span>
        )}
      </div>

      {isLeading && (
        <span
          aria-hidden="true"
          title="Leading choice"
          className="absolute inset-y-0 right-0 w-1.5 bg-white"
        />
      )}
    </div>
  );
};
