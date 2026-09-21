import React from 'react';
import { cn } from '../../lib/utils/cn';

export type HighContrastButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';

export type HighContrastButtonSize = 'sm' | 'md' | 'lg';

export interface HighContrastButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  readonly variant?: HighContrastButtonVariant;
  readonly size?: HighContrastButtonSize;
  /** Disables the button, swaps in the spinner and marks it `aria-busy`. */
  readonly isLoading?: boolean;
  readonly loadingLabel?: string;
  readonly leadingIcon?: React.ReactNode;
  readonly trailingIcon?: React.ReactNode;
  readonly fullWidth?: boolean;
  readonly className?: string;
}

const VARIANT_CLASSES: Readonly<Record<HighContrastButtonVariant, string>> = {
  primary: 'border-white bg-accent-cyan text-surface-obsidian hover:bg-[#00d8e6]',
  secondary: 'border-border-high bg-surface-track text-white hover:border-border-strong hover:bg-surface-raised',
  ghost: 'border-border-high bg-transparent text-text-muted hover:border-border-strong hover:text-white',
  danger: 'border-white bg-accent-crimson text-white hover:bg-[#e01d4f]',
  success: 'border-white bg-accent-emerald text-surface-obsidian hover:bg-[#00e67a]',
};

/**
 * Touch targets never drop below 48px, even at the smallest size, because the
 * dashboard is used on phones with gloves-on thumbs.
 */
const SIZE_CLASSES: Readonly<Record<HighContrastButtonSize, string>> = {
  sm: 'min-h-[48px] gap-1.5 px-3 text-[11px]',
  md: 'min-h-[48px] gap-2 px-4 text-xs',
  lg: 'min-h-[52px] gap-2.5 px-6 text-sm',
};

const BASE_CLASSES = [
  'relative inline-flex min-w-[48px] select-none items-center justify-center rounded-none border-2',
  'font-mono font-black uppercase tracking-wider',
  'transition-[transform,background-color,border-color,color] duration-150 ease-out',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan',
  // Tactile press feedback plus the 2px offset ring described by the design system.
  'active:translate-x-[2px] active:translate-y-[2px] active:outline-2 active:outline-offset-2 active:outline-accent-cyan',
].join(' ');

const Spinner: React.FC = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    className="h-3.5 w-3.5 shrink-0 animate-spin"
    fill="none"
    stroke="currentColor"
    strokeWidth={3}
  >
    <circle cx="12" cy="12" r="9" opacity={0.25} />
    <path d="M21 12a9 9 0 0 0-9-9" strokeLinecap="square" />
  </svg>
);

export const HighContrastButton: React.FC<HighContrastButtonProps> = ({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  loadingLabel = 'Processing',
  leadingIcon,
  trailingIcon,
  fullWidth = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}) => {
  const isDisabled = disabled === true || isLoading === true;

  return (
    <button
      {...rest}
      type={type}
      disabled={isDisabled}
      aria-busy={isLoading ? true : undefined}
      className={cn(
        BASE_CLASSES,
        SIZE_CLASSES[size],
        VARIANT_CLASSES[variant],
        fullWidth && 'w-full',
        isDisabled &&
          'hatch-disabled cursor-not-allowed border-border-strong bg-surface-track text-text-muted',
        className,
      )}
    >
      {isLoading ? <Spinner /> : leadingIcon}
      <span className="truncate">{isLoading ? loadingLabel.toUpperCase() : children}</span>
      {!isLoading && trailingIcon}
    </button>
  );
};
