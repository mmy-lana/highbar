/**
 * Compound molecules: they own interaction affordances (tap targets, hover
 * wiring, timers, overlays) but never data access or domain math.
 */

export { VoteOptionRadioCard } from './VoteOptionRadioCard';
export type { VoteOptionRadioCardProps } from './VoteOptionRadioCard';

export { VoteOptionCheckboxCard } from './VoteOptionCheckboxCard';
export type { VoteOptionCheckboxCardProps } from './VoteOptionCheckboxCard';

export { ChartLegendItem } from './ChartLegendItem';
export type { ChartLegendItemProps } from './ChartLegendItem';

export { CountdownTimerBadge, formatRemainingTime, resolveCountdownState } from './CountdownTimerBadge';
export type { CountdownState, CountdownTimerBadgeProps } from './CountdownTimerBadge';

export { StorageModeIndicator, describeStorageMode, truncateEndpoint } from './StorageModeIndicator';
export type { StorageModeIndicatorProps, StorageModePresentation } from './StorageModeIndicator';

export { SharePollModal, buildPollShareUrl } from './SharePollModal';
export type { SharePollModalProps, ShareFeedbackTone } from './SharePollModal';
