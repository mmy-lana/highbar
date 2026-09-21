import React from 'react';
import { ErrorBoundary } from './components/primitives/ErrorBoundary';
import { PollDashboardShell } from './components/templates/PollDashboardShell';
import { resolveDefaultPollSlug } from './lib/supabase/client';

/**
 * Application entry. The default slug comes from `VITE_POLL_DEFAULT_SLUG` and
 * falls back to the seeded benchmark poll, so the dashboard always has
 * something to render on a cold start. The shell is wrapped in a local error
 * boundary so a fault inside the dashboard cannot take down anything the host
 * page mounts around it (ARCH-01).
 */
export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <PollDashboardShell initialPollSlug={resolveDefaultPollSlug()} />
    </ErrorBoundary>
  );
};

export default App;
