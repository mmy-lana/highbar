import React from 'react';
import { cn } from '../../lib/utils/cn';
import { HighContrastButton } from '../primitives/HighContrastButton';

export type EmptyStateTone = 'neutral' | 'warning' | 'critical';

export interface EmptyStateDisplayProps {
  readonly title: string;
  readonly message: string;
  readonly eyebrow?: string;
  readonly tone?: EmptyStateTone;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly secondaryActionLabel?: string;
  readonly onSecondaryAction?: () => void;
  readonly hint?: string;
  readonly className?: string;
  readonly children?: React.ReactNode;
}

const TONE_FRAME: Readonly<Record<EmptyStateTone, string>> = {
  neutral: 'border-border-high',
  warning: 'border-accent-amber',
  critical: 'border-accent-crimson',
};

const TONE_TEXT: Readonly<Record<EmptyStateTone, string>> = {
  neutral: 'text-accent-cyan',
  warning: 'text-accent-amber',
  critical: 'text-accent-crimson',
};

/**
 * Shared shell for every "nothing to show yet" surface: no poll, no options, no
 * recent activity, no results. It always offers the next useful action instead
 * of leaving the visitor at a dead end.
 */
export const EmptyStateDisplay: React.FC<EmptyStateDisplayProps> = ({
  title,
  message,
  eyebrow = 'No data',
  tone = 'neutral',
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
  hint,
  className,
  children,
}) => {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-col items-center gap-3 border-2 border-dashed bg-surface-midnight p-6 text-center sm:p-10',
        TONE_FRAME[tone],
        className,
      )}
    >
      <p className={cn('font-mono text-[10px] font-bold uppercase tracking-[0.22em]', TONE_TEXT[tone])}>
        {eyebrow}
      </p>
      <h2 className="font-mono text-base font-black tracking-tight text-white sm:text-lg">{title}</h2>
      <p className="max-w-prose font-mono text-xs leading-relaxed text-text-muted">{message}</p>

      {children !== undefined && <div className="w-full max-w-md">{children}</div>}

      {(actionLabel !== undefined || secondaryActionLabel !== undefined) && (
        <div className="mt-2 flex w-full max-w-md flex-col gap-2 sm:flex-row sm:justify-center">
          {actionLabel !== undefined && onAction !== undefined && (
            <HighContrastButton variant="primary" onClick={onAction}>
              {actionLabel}
            </HighContrastButton>
          )}
          {secondaryActionLabel !== undefined && onSecondaryAction !== undefined && (
            <HighContrastButton variant="secondary" onClick={onSecondaryAction}>
              {secondaryActionLabel}
            </HighContrastButton>
          )}
        </div>
      )}

      {hint !== undefined && <p className="font-mono text-[11px] text-text-muted">{hint}</p>}
    </div>
  );
};
