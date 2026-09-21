import React from 'react';
import { cn } from '../../lib/utils/cn';

export type ContrastCardDensity = 'compact' | 'regular' | 'spacious';

export type ContrastCardElement = 'section' | 'article' | 'aside' | 'div';

export interface ContrastCardProps {
  readonly children: React.ReactNode;
  /** Small uppercase label rendered above the title. */
  readonly eyebrow?: string;
  readonly title?: string;
  readonly description?: string;
  readonly actions?: React.ReactNode;
  readonly footer?: React.ReactNode;
  readonly density?: ContrastCardDensity;
  /** Corner tick marks; disable for nested cards to avoid visual noise. */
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
        ['-top-px -left-px', 'border-t-2 border-l-2'],
        ['-top-px -right-px', 'border-t-2 border-r-2'],
        ['-bottom-px -left-px', 'border-b-2 border-l-2'],
        ['-bottom-px -right-px', 'border-b-2 border-r-2'],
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
  showCornerTicks = true,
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
        'relative border-2 border-border-high bg-surface-midnight text-white',
        DENSITY_PADDING[density],
        className,
      )}
    >
      {showCornerTicks && <CornerTicks color={tickColor} />}

      {hasHeader && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b-2 border-border-high pb-3">
          <div className="min-w-0 flex-1">
            {eyebrow !== undefined && (
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-accent-cyan">
                {eyebrow}
              </p>
            )}
            {title !== undefined && (
              <h2 className="mt-1 font-mono text-base font-black tracking-tight text-white sm:text-lg">
                {title}
              </h2>
            )}
            {description !== undefined && (
              <p className="mt-1 max-w-prose font-mono text-xs leading-relaxed text-text-muted">
                {description}
              </p>
            )}
          </div>

          {actions !== undefined && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}

      <div className={cn('min-w-0', bodyClassName)}>{children}</div>

      {footer !== undefined && (
        <footer className="mt-4 border-t-2 border-border-high pt-3">{footer}</footer>
      )}
    </Element>
  );
};
