/**
 * View shells: templates own page-level layout, responsive breakpoints and the
 * wiring between hooks and organisms. Nothing below a template knows how the
 * data layer is configured.
 */

export { PollDashboardShell } from './PollDashboardShell';
export type { PollDashboardShellProps } from './PollDashboardShell';

export { PollDashboardView } from './PollDashboardView';
export type { PollDashboardViewProps } from './PollDashboardView';

export { EmptyStateDisplay } from './EmptyStateDisplay';
export type { EmptyStateDisplayProps, EmptyStateTone } from './EmptyStateDisplay';
