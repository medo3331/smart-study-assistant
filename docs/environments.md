# Environments — Supabase projects

> WARNING: project names are misleading. Trust the refs in this file, not the names.

| Environment | Project name (dashboard) | Project ref | Role |
|---|---|---|---|
| **Production (live)** | `Magiclly-Staging` | `dhtzygcsylbetggamppe` | The real site. `DATABASE_URL` in `.env.local` points here. |
| **Staging (tests)** | `Project1` | `lgaqgkihhmedtdzcgpnc` | Test/experiment copy. Schema verified identical to production on 2026-12-28 (see drift check below). |

## Rules

1. Any schema change, migration, or risky data experiment runs on **staging (Project1) first**.
2. Nothing is applied to production without an explicit owner approval for that specific change.
3. `supabase db dump` / CLI push against the linked project targets **production** — double-check the ref before any CLI command.

## Drift check (read-only, both sides)

`scripts/compare-schemas.mjs` hashes tables, columns, functions, indexes, constraints, policies, triggers, extensions, enums, sequences, and views on both projects and reports any drift. Management API token for staging is read from the local Supabase CLI credential (`SUPABASE_MGMT_TOKEN` env, session-only, never printed/committed).

Last verified: 2026-12-28 — all 11 categories identical (exit 0).
