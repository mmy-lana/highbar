import React from 'react';
import { PollDashboardShell } from './components/templates/PollDashboardShell';
import { resolveDefaultPollSlug } from './lib/supabase/client';

/**
 * Application entry. The default slug comes from `VITE_POLL_DEFAULT_SLUG` and
 * falls back to the seeded benchmark poll, so the dashboard always has
 * something to render on a cold start.
 */
export const App: React.FC = () => {
  return <PollDashboardShell initialPollSlug={resolveDefaultPollSlug()} />;
};

export default App;
