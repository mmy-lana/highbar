# HIGHBAR database layer

The application runs against either engine without a code change:

| Engine | Activated when | Behaviour |
| :--- | :--- | :--- |
| **Supabase (live)** | `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set **and** the bootstrap probe succeeds within 1500 ms | PostgREST reads, `cast_ballot` RPC writes, Realtime `postgres_changes` push updates |
| **Offline mock** | No credentials, unreachable endpoint, slow probe, `VITE_POLL_FORCE_ENGINE=offline-mock`, or the browser goes offline | Local storage persistence, Web Locks write serialisation, `BroadcastChannel` multi-tab sync, identical ballot rules |

## Applying the migrations

```bash
# Local Docker Supabase
supabase start
supabase db reset          # applies supabase/migrations/*.sql and seeds demo polls

# or straight through psql against any Postgres 14+
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20260101000000_init_highbar.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20260101000100_seed_demo_polls.sql
```

Both migrations are idempotent and can be replayed safely.

## What the schema guarantees

- `cast_ballot(poll_id, option_ids, voter_fingerprint, user_id)` is `SECURITY DEFINER` and runs in a single transaction: it validates poll state, enforces single-choice and `max_choices` limits, enforces the per-fingerprint de-duplication index, inserts the audit rows, increments `poll_options.vote_count`, and updates `polls.total_votes` — all or nothing.
- `public.votes` has **no client-facing policy**: ballots can only be written by the RPC, so the counters can never drift from the audit trail. If a deployment needs the per-voter ballot history lookup to be server-side, add a narrow `select` policy (the client already handles the "no history visible" case by treating the RPC as the authority on duplicates).
- `polls` and `poll_options` are published on `supabase_realtime`, which is what the driver subscribes to.

## Verification

The data layer is covered by 168 headless tests:

```bash
pnpm run test        # Hare-Niemeyer math, fingerprinting, seed integrity, both drivers
pnpm run verify      # typecheck + tests + production build
```
