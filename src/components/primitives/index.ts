/**
 * Atomic UI primitives: the only components allowed to define raw colour,
 * spacing and border decisions. Every molecule, organism and template composes
 * from this barrel.
 */

export { HighContrastButton } from './HighContrastButton';
export type {
  HighContrastButtonProps,
  HighContrastButtonSize,
  HighContrastButtonVariant,
} from './HighContrastButton';

export { TabularNumericDisplay } from './TabularNumericDisplay';
export type { NumericSize, NumericTone, TabularNumericDisplayProps } from './TabularNumericDisplay';

export { MetricPill } from './MetricPill';
export type { MetricPillProps } from './MetricPill';

export { HighContrastProgressBar } from './HighContrastProgressBar';
export type { HighContrastProgressBarProps, ProgressBarSize } from './HighContrastProgressBar';

export { StatusPulseBadge } from './StatusPulseBadge';
export type { StatusPulseBadgeProps, StatusPulseSize, StatusPulseTone } from './StatusPulseBadge';

export { ContrastCard } from './ContrastCard';
export type { ContrastCardDensity, ContrastCardElement, ContrastCardProps } from './ContrastCard';

export {
  ErrorBoundary,
  ErrorFallback,
  APP_STORAGE_KEY_PREFIX,
  purgeApplicationStorage,
  rebootApplication,
} from './ErrorBoundary';
export type { ErrorBoundaryProps, ErrorFallbackProps } from './ErrorBoundary';
