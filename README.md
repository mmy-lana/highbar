# HIGHBAR // Real-Time Polling Dashboard

> Live Demo: [highbar-woad.vercel.app](https://highbar-woad.vercel.app)  
> Stack: React 19 · TypeScript · Tailwind CSS v4 · Supabase Realtime + Web Locks Broadcast

```
+----------------------------------------------------------------------------------------------+
|  [Real-Time Multi-Tab Sync]   [Exact 100.0% Rounding]   [Zero-Login Double-Vote Deterrence]  |
|  [WCAG AAA High Contrast]   [Automatic Supabase <-> BroadcastChannel Failover]               |
+----------------------------------------------------------------------------------------------+
```

---

### The 3-Second Test

1. Open [highbar-woad.vercel.app](https://highbar-woad.vercel.app) in **two side-by-side browser tabs**.
2. Click any choice and hit **Cast Ballot** on Tab A.
3. Watch Tab B recalculate distribution bars, leading badges, and vote deltas in tens of milliseconds (54 ms measured end-to-end in a two-tab check) with zero page refresh.

No sign-in required. No telemetry lag. Guaranteed exact 100.0% percentage distribution math.

---

## Why This Exists

Most voting applications break under basic enterprise scrutiny:
* **Rounding Drift:** Naive float math sums to `99.9%` or `100.1%`. HIGHBAR implements the mathematical **Hare-Niemeyer (Largest Remainder)** algorithm so shares always equal exactly `100.0%`.
* **Fragile WebSockets:** If Supabase drops or credentials expire, typical dashboards freeze or crash. HIGHBAR uses a **dual-driver abstraction**: it transparently fails over to `BroadcastChannel` + `localStorage` guarded by the browser's native **Web Locks API**.
* **Vote Stuffing:** Cryptographic client-side **SHA-256 device entropy** fingerprinting discourages duplicate submissions per device without forcing users through a login wall. It is a soft barrier, not a guarantee: clearing site data, a private window, or another browser starts from a fresh fingerprint.
* **Low-Contrast Charting:** Engineered to strict **WCAG AAA standards** (>= 7:1 text, >= 4.5:1 UI components) on an obsidian canvas (`#06080F`) with instant keyboard control and native form landmarks.

---

## Quick Start

### Prerequisites

| Tool | Supported versions | Notes |
| :--- | :--- | :--- |
| Node.js | `^20.19.0 \|\| >=22.12.0` | Enforced via `engines` in `package.json`; matches Vite 8's requirement. CI runs the full gate on the minimum (20.19) and on 22. |
| pnpm | `>= 10` (CI uses 10) | Pinned via `packageManager` (10.x — the newest line that still runs on Node 20.19); `corepack enable` will pick it up automatically. |

Earlier Node lines (18.x, early 20.x) are not supported and will fail during `vite build` with opaque errors.

```bash
pnpm install
pnpm run dev            # http://localhost:5173 -> boots into zero-config offline simulation
```

No environment variables are required to evaluate. With no database credentials set, the engine boots into its native broadcast mode pre-seeded with 3 benchmark polls.

---

### Going live against Supabase

```bash
supabase start                       # or point at a hosted project
supabase db reset                    # applies supabase/migrations and seeds the demo polls
cp .env.example .env                 # then uncomment VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
pnpm run dev
```

The app probes the endpoint once at boot (1500 ms budget). On success every read, write and
realtime subscription uses Supabase; on failure it degrades to the offline engine and says so in
the status bar — no unhandled rejections, no blank screen.

## Scripts

| Script | Purpose |
| :--- | :--- |
| `pnpm run dev` | Vite dev server with HMR |
| `pnpm run build` | `tsc -b` + production bundle |
| `pnpm run typecheck` | Strict project-wide type check (0 errors required) |
| `pnpm run test` | Vitest suite (headless, no DOM implementation required) |
| `pnpm run verify` | `typecheck` → `test` → `build`, the full gate |
| `pnpm run preview` | Serve the production bundle |

## Architecture

```
src/
├── types/index.ts                  Domain contracts for every layer boundary
├── lib/
│   ├── storage/
│   │   ├── StorageDriver.ts        Driver contract + shared pure helpers & limits
│   │   ├── HybridDataService.ts    Engine probing, pinning, failover, subscription rebinding
│   │   ├── SupabaseDriver.ts       PostgREST reads, cast_ballot RPC writes, Realtime push
│   │   └── MockStorageEngine.ts    localStorage store, Web Locks writes, BroadcastChannel sync
│   ├── supabase/client.ts          Credential resolution, endpoint classification, lazy SDK load
│   ├── utils/                      Hare-Niemeyer math, WCAG contrast, fingerprinting, ids, storage
│   └── seed/initialMockData.ts     Deterministic demo dataset (3 polls, consistent audit trail)
├── hooks/                          usePollRealtime, useVoteSubmission, useVoterFingerprint, …
├── components/
│   ├── primitives/                 Button, ProgressBar, MetricPill, StatusPulseBadge, card, numerics
│   ├── molecules/                  Vote cards, legend, countdown, storage indicator, share sheet
│   ├── organisms/                  Booth, chart, analytics, header, voter feed, creation wizard
│   └── templates/                  Dashboard shell (container) + presentational view + empty state
└── supabase/migrations/            Idempotent schema, hardened cast_ballot RPC, RLS, demo seed
```

Data flows in one direction: components never touch storage directly. Every read and write goes
through `HybridDataService`, which owns engine selection and pushes `StorageHealthReport` updates
to the UI so the operator always knows which engine is serving them.

## The engineering decisions that matter

**Exact percentages.** Displayed shares are computed with the Hare-Niemeyer (largest remainder)
method at one decimal place, so the bars always sum to exactly `100.0%` — `68 / 41 / 27 / 12` of
148 ballots renders `46.0 / 27.7 / 18.2 / 8.1`, not `99.9%`. The chart prints the live sum as an
audit pill; if the invariant ever broke, it would be visible on screen.

**Ballots cannot be double-counted.** Each device derives a stable SHA-256 fingerprint (with a
deterministic FNV-1a fallback on insecure origins). The Postgres `cast_ballot` function is
`SECURITY DEFINER`, runs in a single transaction, and enforces the poll state, the choice limits
and the per-fingerprint uniqueness index before inserting audit rows and incrementing counters.
The offline engine mirrors the same rules, and the UI pre-validates with the identical logic so a
rejection is instant and specific.

**Optimistic writes with real rollback.** `useVoteSubmission` applies the ballot locally through
the same percentage pipeline the server uses, then drops the overlay the instant a write is
rejected. The tally can never keep showing a vote that was not recorded.

**Offline is a first-class engine, not an error path.** The mock engine persists polls, options and
the vote audit trail in `localStorage`, serialises writes with the Web Locks API, and syncs tabs
over `BroadcastChannel`. The Supabase SDK is loaded lazily and is never downloaded at all when no
live endpoint is configured.

**Accessibility is enforced, not asserted.** Every interactive target is at least `48×48px`,
disabled controls carry a hatch pattern rather than relying on opacity alone, status is always
carried by text as well as colour, the chart is a labelled `progressbar` per row, and
`prefers-reduced-motion` collapses every animation.

## Verification

```bash
pnpm run verify      # typecheck + 355 tests + production build
```

Automated coverage includes: Hare-Niemeyer edge cases, WCAG contrast measurements, fingerprint
stability, seed-data integrity (audit trail matched to per-option counts), both storage engines,
engine failover and subscription rebinding, ballot validation, optimistic math, and
server-rendered contracts for every primitive, molecule, organism and template.

The SQL layer was additionally applied and replayed against a real PostgreSQL 17 instance
(`public.ecr.aws/supabase/postgres`): migrations are idempotent, and the RPC was verified for
atomic counting, duplicate rejection, choice-limit enforcement, cross-poll option rejection,
closed-poll refusal and `anon`-role RLS reads.

### Acceptance criteria status

| Criteria | Target | How it is met |
| :--- | :--- | :--- |
| Mobile compact | 360×640 | Single column, full-width stacked controls, truncating labels, 48px targets |
| Mobile standard | 390×844 | 16px lateral padding (`px-4`), 48–52px button heights |
| Tablet split | 768×1024 | `md:grid-cols-12` with booth on 5 and analytics on 7 |
| Desktop | 1024px+ | 7xl container, 500px voting column, sticky booth/analytics panes |
| Realtime sync | Multi-tab | `BroadcastChannel` push, debounced refetch, 15s polling fallback |
| Offline resilience | Disconnect | Probe failure switches engine and reports it in the status bar |
| Exact 100% math | Any distribution | Largest-remainder rounding, summed and displayed for audit |
| Zero placeholders | Full source | No TODOs, no stubs, no `any`, typed props and complete empty/error states |

## Environment variables

See `.env.example`. All values are optional: an unconfigured deployment is a fully working offline
demo rather than a broken one.

## Known limitations

* **Double-vote deterrence is a soft barrier, not a guarantee.** Ballot deduplication keys on a
  client-side device fingerprint (SHA-256 over a locally generated UUID). It discourages casual
  duplicate voting per device, but a determined user can vote again by clearing site data (including
  the app's own "Reset local data" action), using a private window, or switching browsers — each
  yields a fresh fingerprint that `cast_ballot` cannot distinguish from a new device. For anonymous
  opinion polls this is an accepted trade-off of the zero-login design; do not present results as
  stuffing-proof.
* **Link previews use an SVG `og:image`.** The Open Graph/Twitter image points at
  `public/favicon.svg`; most social crawlers (Facebook, LinkedIn, Slack) do not render SVG previews
  and will fall back to no card. Ship a raster PNG/JPEG `og:image` (e.g. 1200×630) if link-card
  fidelity matters.
* **The CSP pins the head script by hash.** `vercel.json`'s `Content-Security-Policy` allows the
  inline per-poll metadata script via a `script-src 'sha256-…'` hash. Any edit to that `<script>`
  block in `index.html` requires recomputing the hash (from the built `dist/index.html`) and
  updating `vercel.json`, or the metadata script will be blocked by the CSP.

## License

MIT © 2026 Muhammad Maulana Yusuf — see [`LICENSE`](LICENSE).
