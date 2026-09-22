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
--   * SEC-02: `cast_ballot` derives vote attribution from `auth.uid()` and
--     ignores the client-supplied `p_user_id` parameter.
--   * SEC-01/DATA-01: `get_voter_ballot` resolves one fingerprint's ballot
--     without exposing `public.votes`, and `create_poll_with_options` writes a
--     poll and its options atomically. Both are SECURITY DEFINER with a pinned
--     `search_path`, and EXECUTE is revoked from PUBLIC before the explicit role
--     grants are applied.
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
  v_user_id uuid;
begin
  -- SEC-02: never trust a client-supplied identity. Attribution comes from the
  -- verified JWT claim; `p_user_id` is retained in the signature for backwards
  -- compatibility with already-deployed clients and is deliberately ignored, so
  -- a caller cannot pin a ballot on another user's account.
  v_user_id := auth.uid();

  -- SEC-03: serialize concurrent ballot attempts per voter on this poll to eliminate
  -- Read Committed TOCTOU race conditions where concurrent requests double-cast.
  perform pg_advisory_xact_lock(hashtext(p_poll_id::text), hashtext(p_voter_fingerprint));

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
    values (p_poll_id, v_opt_id, v_user_id, p_voter_fingerprint);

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

-- 7b. VOTER BALLOT LOOKUP RPC -------------------------------------------------
-- SEC-01/DATA-01: the dashboard resolves `hasUserVoted` after a reload, but
-- `public.votes` has no client-facing SELECT policy and must never get one — a
-- `using (true)` policy would expose every voter's audit trail (fingerprints and
-- timestamps) to any anonymous caller. This function discloses only the option
-- ids recorded for the single fingerprint the caller already supplied.
create or replace function public.get_voter_ballot(
  p_poll_id uuid,
  p_voter_fingerprint text
)
returns table (option_id uuid)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select v.option_id
  from public.votes v
  where v.poll_id = p_poll_id
    and v.voter_fingerprint = p_voter_fingerprint
    and p_voter_fingerprint is not null
    and char_length(trim(p_voter_fingerprint)) >= 16
  order by v.created_at asc;
$$;

-- CREATE FUNCTION grants EXECUTE to PUBLIC implicitly. Revoke it so the explicit
-- role grants in section 10 are the complete grant surface.
revoke all on function public.get_voter_ballot(uuid, text) from public;

-- 7c. ATOMIC POLL AUTHORING RPC ----------------------------------------------
-- SEC-01/DATA-01: `public.poll_options` has no blanket INSERT policy (see
-- section 9), so authoring runs through this SECURITY DEFINER function. Poll and
-- options are inserted in one transaction: a rejected option can no longer leave
-- a poll behind with zero options, which the previous client-side two-step
-- insert could not prevent because RLS refused the compensating delete.
create or replace function public.create_poll_with_options(
  p_title text,
  p_description text,
  p_category text,
  p_slug text,
  p_expires_at timestamptz,
  p_allow_multiple boolean,
  p_max_choices integer,
  p_options jsonb
)
returns table (poll_id uuid, slug text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_poll_id uuid;
  v_slug text;
  v_option_count integer;
  v_max_choices smallint;
  v_option jsonb;
  v_option_text text;
  v_color_token text;
  v_index integer := 0;
begin
  -- Server-side validation is authoritative; the client mirror exists only to
  -- give the operator instant feedback.
  if p_title is null or char_length(trim(p_title)) < 3 or char_length(p_title) > 200 then
    raise exception 'A poll question between 3 and 200 characters is required';
  end if;

  if p_slug is null or char_length(p_slug) > 80 or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'A valid poll slug is required';
  end if;

  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'The closing time must be in the future';
  end if;

  if p_options is null or jsonb_typeof(p_options) <> 'array' then
    raise exception 'Poll options must be a JSON array';
  end if;

  v_option_count := jsonb_array_length(p_options);
  if v_option_count < 2 or v_option_count > 8 then
    raise exception 'A poll requires between 2 and 8 options';
  end if;

  v_max_choices := coalesce(p_max_choices, 1);
  if v_max_choices < 1 then
    raise exception 'max_choices must be at least 1';
  end if;
  if not coalesce(p_allow_multiple, false) then
    v_max_choices := 1;
  elsif v_max_choices > v_option_count then
    v_max_choices := v_option_count::smallint;
  end if;

  insert into public.polls (
    title, description, category, slug, expires_at,
    allow_multiple, max_choices, require_auth, created_by, total_votes
  )
  values (
    trim(p_title),
    coalesce(trim(p_description), ''),
    coalesce(nullif(trim(p_category), ''), 'General'),
    p_slug,
    p_expires_at,
    coalesce(p_allow_multiple, false),
    v_max_choices,
    false,
    auth.uid(),
    0
  )
  returning polls.id, polls.slug into v_poll_id, v_slug;

  for v_option in select value from jsonb_array_elements(p_options)
  loop
    if jsonb_typeof(v_option) <> 'object' then
      raise exception 'Each poll option must be a JSON object';
    end if;

    v_option_text := trim(coalesce(v_option ->> 'text', ''));
    if char_length(v_option_text) < 1 or char_length(v_option_text) > 160 then
      raise exception 'Option % must contain between 1 and 160 characters', v_index + 1;
    end if;

    v_color_token := coalesce(v_option ->> 'color_token', '');
    if v_color_token !~ '^#[0-9A-Fa-f]{6}$' then
      v_color_token := '#00F0FF';
    end if;

    insert into public.poll_options (poll_id, text, order_index, vote_count, color_token)
    values (v_poll_id, v_option_text, v_index, 0, v_color_token);

    v_index := v_index + 1;
  end loop;

  return query select v_poll_id, v_slug;
end;
$$;

revoke all on function public.create_poll_with_options(text, text, text, text, timestamptz, boolean, integer, jsonb) from public;

-- 7d. RECENT POLL ACTIVITY RPC ------------------------------------------------
-- DATA-04: provides a sanitized public activity stream without exposing raw
-- voter fingerprints or granting SELECT privileges on `public.votes`.
create or replace function public.get_recent_poll_activity(
  p_poll_id uuid,
  p_limit integer default 25
)
returns table (
  id uuid,
  poll_id uuid,
  option_id uuid,
  created_at timestamptz,
  fingerprint_preview text,
  option_text text,
  color_token text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    v.id,
    v.poll_id,
    v.option_id,
    v.created_at,
    substr(v.voter_fingerprint, 1, 8) as fingerprint_preview,
    o.text as option_text,
    o.color_token
  from public.votes v
  join public.poll_options o on o.id = v.option_id
  where v.poll_id = p_poll_id
  order by v.created_at desc
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;

revoke all on function public.get_recent_poll_activity(uuid, integer) from public;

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
-- counters and the audit trail in lockstep. Voters read their own ballot through
-- `get_voter_ballot`, not through the table.

-- SEC-01: option inserts are scoped to the poll's creator. The blanket variant
-- (`exists (select 1 from polls p where p.id = poll_id)`) was rejected: it only
-- proves the parent poll exists, so any anonymous client could append options to
-- somebody else's poll, inflating its ballot surface and skewing its
-- percentages. Anonymous authoring is served by `create_poll_with_options`.
drop policy if exists "Poll creators can add options to their own polls" on public.poll_options;
create policy "Poll creators can add options to their own polls"
  on public.poll_options for insert
  with check (
    exists (
      select 1
      from public.polls p
      where p.id = poll_id
        and p.created_by is not null
        and p.created_by = auth.uid()
    )
  );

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
      execute format('grant execute on function public.get_voter_ballot(uuid, text) to %I', v_role);
      execute format('grant execute on function public.get_recent_poll_activity(uuid, integer) to %I', v_role);
      execute format(
        'grant execute on function public.create_poll_with_options(text, text, text, text, timestamptz, boolean, integer, jsonb) to %I',
        v_role
      );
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
