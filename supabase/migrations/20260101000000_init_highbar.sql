-- =============================================================================
-- HIGHBAR // Realtime polling engine — initial schema
-- -----------------------------------------------------------------------------
-- Implements plan.md section 2.1 with the following hardening:
--
--   * Every statement is idempotent, so the migration can be replayed.
--   * The realtime publication is created/updated defensively, which keeps the
--     migration runnable on a vanilla Postgres instance (CI) as well as on a
--     Supabase project where `supabase_realtime` already exists.
--   * `cast_ballot` rejects empty ballots and options that do not belong to the
--     poll instead of silently recording an audit row without a count.
--   * The plan's permissive `insert` policy on `public.votes` is intentionally
--     NOT created: it would let any client append audit rows without touching
--     the counters, desynchronising the dashboard from its own audit trail.
--     `cast_ballot` is SECURITY DEFINER and writes as the table owner, so it is
--     the only path that can record a ballot.
--   * Foreign keys into `auth.users` are added only when that schema exists.
-- =============================================================================

begin;

-- 1. EXTENSIONS ---------------------------------------------------------------
create extension if not exists "uuid-ossp";

-- Compatibility shim: Supabase ships `auth.uid()`, a vanilla Postgres does not.
-- The shim is only created when the function is missing, so a Supabase project
-- keeps its real implementation.
do $$
begin
  if not exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'auth' and p.proname = 'uid'
  ) then
    create schema if not exists auth;
    execute $shim$
      create function auth.uid() returns uuid language sql stable as $body$
        select null::uuid
      $body$
    $shim$;
  end if;
end
$$;

-- 2. POLLS --------------------------------------------------------------------
create table if not exists public.polls (
  id uuid primary key default uuid_generate_v4(),
  title text not null check (char_length(trim(title)) >= 3 and char_length(title) <= 200),
  description text default '',
  category text not null default 'General',
  slug text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz,
  is_closed boolean not null default false,
  allow_multiple boolean not null default false,
  max_choices smallint not null default 1 check (max_choices >= 1),
  require_auth boolean not null default false,
  created_by uuid,
  total_votes bigint not null default 0 check (total_votes >= 0)
);

-- 3. POLL OPTIONS -------------------------------------------------------------
create table if not exists public.poll_options (
  id uuid primary key default uuid_generate_v4(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  text text not null check (char_length(trim(text)) >= 1 and char_length(text) <= 160),
  order_index integer not null default 0,
  vote_count bigint not null default 0 check (vote_count >= 0),
  color_token text not null default '#00F0FF',
  created_at timestamptz not null default now()
);

-- 4. VOTES (AUDIT & DEDUPLICATION) -------------------------------------------
create table if not exists public.votes (
  id uuid primary key default uuid_generate_v4(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  user_id uuid,
  voter_fingerprint text not null check (char_length(voter_fingerprint) >= 16),
  created_at timestamptz not null default now()
);

-- 5. CONDITIONAL FOREIGN KEYS INTO auth.users ---------------------------------
do $$
begin
  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'auth' and c.relname = 'users'
  ) then
    if not exists (select 1 from pg_constraint where conname = 'polls_created_by_fkey') then
      alter table public.polls
        add constraint polls_created_by_fkey
        foreign key (created_by) references auth.users(id) on delete set null;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'votes_user_id_fkey') then
      alter table public.votes
        add constraint votes_user_id_fkey
        foreign key (user_id) references auth.users(id) on delete set null;
    end if;
  end if;
end
$$;

-- 6. INDEXES ------------------------------------------------------------------
create unique index if not exists idx_unique_fingerprint_per_option
  on public.votes (poll_id, option_id, voter_fingerprint);

create index if not exists idx_poll_options_poll_order
  on public.poll_options (poll_id, order_index);

create index if not exists idx_votes_poll_fingerprint
  on public.votes (poll_id, voter_fingerprint);

create index if not exists idx_polls_slug on public.polls (slug);

-- 7. ATOMIC VOTE INCREMENT RPC ------------------------------------------------
create or replace function public.cast_ballot(
  p_poll_id uuid,
  p_option_ids uuid[],
  p_voter_fingerprint text,
  p_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_variable
declare
  v_is_closed boolean;
  v_expires_at timestamptz;
  v_allow_multiple boolean;
  v_max_choices smallint;
  v_selection_count integer;
  v_opt_id uuid;
begin
  if p_voter_fingerprint is null or char_length(trim(p_voter_fingerprint)) < 16 then
    raise exception 'A valid voter fingerprint is required';
  end if;

  v_selection_count := coalesce(array_length(p_option_ids, 1), 0);
  if v_selection_count = 0 then
    raise exception 'Select at least one option before casting your ballot';
  end if;

  select is_closed, expires_at, allow_multiple, max_choices
  into v_is_closed, v_expires_at, v_allow_multiple, v_max_choices
  from public.polls
  where id = p_poll_id;

  if not found then
    raise exception 'Poll not found';
  end if;

  if v_is_closed or (v_expires_at is not null and now() >= v_expires_at) then
    raise exception 'This poll is closed';
  end if;

  if not v_allow_multiple then
    if v_selection_count > 1 then
      raise exception 'Multiple selections not permitted for this poll';
    end if;

    if exists (
      select 1 from public.votes
      where poll_id = p_poll_id and voter_fingerprint = p_voter_fingerprint
    ) then
      raise exception 'Ballot already cast for this poll';
    end if;
  else
    if v_selection_count > v_max_choices then
      raise exception 'Selected options exceed the maximum allowed choices';
    end if;

    if exists (
      select 1
      from public.votes
      where poll_id = p_poll_id
        and voter_fingerprint = p_voter_fingerprint
        and option_id = any (p_option_ids)
    ) then
      raise exception 'Ballot already cast for one of the selected options';
    end if;

    if (
      select count(*)
      from public.votes
      where poll_id = p_poll_id and voter_fingerprint = p_voter_fingerprint
    ) + v_selection_count > v_max_choices then
      raise exception 'Selected options exceed the maximum allowed choices';
    end if;
  end if;

  foreach v_opt_id in array p_option_ids
  loop
    insert into public.votes (poll_id, option_id, user_id, voter_fingerprint)
    values (p_poll_id, v_opt_id, p_user_id, p_voter_fingerprint);

    update public.poll_options
    set vote_count = vote_count + 1
    where id = v_opt_id and poll_id = p_poll_id;

    if not found then
      raise exception 'Option % does not belong to this poll', v_opt_id;
    end if;
  end loop;

  update public.polls
  set total_votes = total_votes + v_selection_count,
      updated_at = now()
  where id = p_poll_id;
end;
$$;

-- 8. REALTIME PUBLICATION -----------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'polls'
  ) then
    alter publication supabase_realtime add table public.polls;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'poll_options'
  ) then
    alter publication supabase_realtime add table public.poll_options;
  end if;
end
$$;

-- 9. ROW LEVEL SECURITY -------------------------------------------------------
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.votes enable row level security;

drop policy if exists "Public polls are viewable by everyone" on public.polls;
create policy "Public polls are viewable by everyone"
  on public.polls for select using (true);

drop policy if exists "Public poll options are viewable by everyone" on public.poll_options;
create policy "Public poll options are viewable by everyone"
  on public.poll_options for select using (true);

-- Community sandbox authoring: anyone may publish a poll.
drop policy if exists "Public users can create polls" on public.polls;
create policy "Public users can create polls"
  on public.polls for insert with check (true);

drop policy if exists "Poll creators can update their own polls" on public.polls;
create policy "Poll creators can update their own polls"
  on public.polls for update using (auth.uid() = created_by) with check (auth.uid() = created_by);

-- `public.votes` deliberately has no client-facing policy: ballots are only
-- written through the SECURITY DEFINER `cast_ballot` function, which keeps the
-- counters and the audit trail in lockstep. Add a narrow SELECT policy here if
-- the deployment needs the per-voter ballot history lookup to be server-side.

-- 10. GRANTS ------------------------------------------------------------------
-- Supabase ships the anon/authenticated/service_role roles; a vanilla Postgres
-- does not, so every grant is applied per role only when that role exists.
do $$
declare
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role']
  loop
    if exists (select 1 from pg_roles where rolname = v_role) then
      execute format('grant usage on schema public to %I', v_role);
      execute format('grant select on public.polls to %I', v_role);
      execute format('grant select on public.poll_options to %I', v_role);
      execute format('grant insert on public.polls to %I', v_role);
      execute format('grant insert on public.poll_options to %I', v_role);
      execute format('grant execute on function public.cast_ballot(uuid, uuid[], text, uuid) to %I', v_role);
    end if;
  end loop;

  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'grant update on public.polls to authenticated';
  end if;

  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant select on public.votes to service_role';
    execute 'grant update on public.polls to service_role';
  end if;
end
$$;

commit;
