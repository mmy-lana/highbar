import React from 'react';
import { cn } from '../../lib/utils/cn';

export type ContrastCardDensity = 'compact' | 'regular' | 'spacious';

export type ContrastCardElement = 'section' | 'article' | 'aside' | 'div';

export interface ContrastCardProps {
  readonly children: React.ReactNode;
  /** Small label rendered above the title. */
  readonly eyebrow?: string;
  readonly title?: string;
  readonly description?: string;
  readonly actions?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly density?: ContrastCardDensity;
  /** Corner tick marks; opt in on the primary card only to avoid visual noise. */
  readonly showCornerTicks?: boolean;
  readonly tickColor?: string;
  readonly className?: string;
  readonly bodyClassName?: string;
  readonly as?: ContrastCardElement;
  readonly ariaLabel?: string;
  readonly id?: string;
}

const DENSITY_PADDING: Readonly<Record<ContrastCardDensity, string>> = {
  compact: 'p-3 sm:p-4',
  regular: 'p-4 sm:p-6',
  spacious: 'p-5 sm:p-8',
};

interface CornerTicksProps {
  readonly color: string;
}

const CornerTicks: React.FC<CornerTicksProps> = ({ color }) => (
  <>
    {(
      [
        ['-top-px -left-px', 'border-t border-l'],
        ['-top-px -right-px', 'border-t border-r'],
        ['-bottom-px -left-px', 'border-b border-l'],
        ['-bottom-px -right-px', 'border-b border-r'],
      ] as const
    ).map(([position, edges]) => (
      <span
        key={position}
        aria-hidden="true"
        className={cn('pointer-events-none absolute h-3.5 w-3.5', position, edges)}
        style={{ borderColor: color }}
      />
    ))}
  </>
);

/**
 * Elevated panel container of the dashboard: midnight surface, 2px structural
 * border, optional corner ticks and an optional header/footer composition slot.
 */
export const ContrastCard: React.FC<ContrastCardProps> = ({
  children,
  eyebrow,
  title,
  description,
  actions,
  footer,
  density = 'regular',
  showCornerTicks = false,
  tickColor = '#00F0FF',
  className,
  bodyClassName,
  as: Element = 'section',
  ariaLabel,
  id,
}) => {
  const hasHeader = eyebrow !== undefined || title !== undefined || description !== undefined || actions !== undefined;

  return (
    <Element
      id={id}
      aria-label={ariaLabel}
      className={cn(
       'relative border border-border-high bg-surface-midnight text-white',
        DENSITY_PADDING[density],
        className,
      )}
    >
      {showCornerTicks && <CornerTicks color={tickColor} />}

      {hasHeader && (
        // Stacked on phones: the title (the poll question) gets the full width and
        // the actions sit underneath it instead of eating its column.
        <header className="mb-4 flex flex-col gap-3 border-b border-border-high pb-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0 flex-1">
            {eyebrow !== undefined && (
              <p className="font-mono text-xs font-semibold text-accent-cyan">{eyebrow}</p>
            )}
            {title !== undefined && (
              <h2 className="mt-1 text-balance break-words font-mono text-xl font-bold leading-snug tracking-tight text-white sm:text-2xl">
                {title}
              </h2>
            )}
            {description !== undefined && (
              <p className="mt-1 max-w-prose font-mono text-sm leading-relaxed text-text-muted">
                {description}
              </p>
            )}
          </div>

          {actions !== undefined && (
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>
          )}
        </header>
      )}

      <div className={cn('min-w-0', bodyClassName)}>{children}</div>

      {footer !== undefined && (
        <footer className="mt-4 border-t border-border-high pt-3">{footer}</footer>
      )}
    </Element>
  );
};
