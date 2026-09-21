-- =============================================================================
-- HIGHBAR // Demo dataset for the live Supabase engine
-- -----------------------------------------------------------------------------
-- Mirrors `src/lib/seed/initialMockData.ts` exactly (same ids, slugs, option
-- texts, colour tokens and vote counts), so the dashboard shows the same three
-- polls whether it is running against Supabase or in offline simulation mode.
--
-- The rows are aggregate imports of ballots cast before the deployment existed;
-- no audit rows are fabricated, so the live activity feed starts empty and
-- fills up with real ballots.
--
-- Idempotent: replaying the migration leaves existing rows untouched.
-- =============================================================================

begin;

insert into public.polls (
  id, title, description, category, slug, created_at, updated_at, expires_at,
  is_closed, allow_multiple, max_choices, require_auth, total_votes
)
values
  (
    '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001',
    'Which stack ships the fastest in 2026?',
    'Benchmark poll for the realtime engine. Vote for the frontend stack you would start a production dashboard with today.',
    'Engineering',
    'tech-stack-choice',
    now() - interval '14 days',
    now() - interval '14 days' + interval '60 minutes',
    now() + interval '3 days',
    false, false, 1, false, 0
  ),
  (
    '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002',
    'Dark mode forever, or light mode purist?',
    'Interface preference pulse. The winner decides the default theme of the next dashboard release.',
    'Design',
    'dark-mode-vs-light',
    now() - interval '24 hours',
    now() - interval '23 hours',
    now() + interval '7 days',
    false, false, 1, false, 0
  ),
  (
    '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003',
    'High stakes architecture review',
    'Multi-select ballot: pick up to two architectures you would defend in a scale review. Closes shortly, watch the countdown.',
    'Infrastructure',
    'high-stakes-architecture',
    now() - interval '5 hours',
    now() - interval '4 hours',
    now() + interval '45 minutes',
    false, true, 2, false, 0
  )
on conflict (id) do nothing;

insert into public.poll_options (id, poll_id, text, order_index, vote_count, color_token, created_at)
values
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2001', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001', 'React 19 + TypeScript', 0, 68, '#00F0FF', now() - interval '14 days'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2002', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001', 'Svelte 5 Runes', 1, 41, '#FFB800', now() - interval '14 days'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2003', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001', 'Vue 3 Composition API', 2, 27, '#A855F7', now() - interval '14 days'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2004', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001', 'SolidJS Signals', 3, 12, '#00FF88', now() - interval '14 days'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2101', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002', 'Obsidian Void: always dark', 0, 92, '#00F0FF', now() - interval '24 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2102', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002', 'Light mode purist', 1, 30, '#FFB800', now() - interval '24 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2103', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002', 'System auto-sync', 2, 18, '#00FF88', now() - interval '24 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2104', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002', 'High-contrast hybrid', 3, 6, '#A855F7', now() - interval '24 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2201', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003', 'Modular monolith + Postgres', 0, 24, '#00F0FF', now() - interval '5 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2202', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003', 'Microservices + Kafka', 1, 39, '#FFB800', now() - interval '5 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2203', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003', 'Serverless edge functions', 2, 15, '#00FF88', now() - interval '5 hours'),
  ('8f1c2d40-5a11-4b7e-9c31-2a6f5d0e2204', '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003', 'Event-sourced CQRS', 3, 21, '#A855F7', now() - interval '5 hours')
on conflict (id) do nothing;

-- Keep the aggregate counters in lockstep with the option rows, which is the
-- same invariant `cast_ballot` maintains on every write.
update public.polls p
set total_votes = coalesce(
  (select sum(o.vote_count) from public.poll_options o where o.poll_id = p.id),
  0
)
where p.id in (
  '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1001',
  '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1002',
  '8f1c2d40-5a11-4b7e-9c31-2a6f5d0e1003'
);

commit;
