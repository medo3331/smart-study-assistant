# Magicly — Unified Credits Implementation Plan

**Version:** 1.0 · **Date:** 5 Dec 2026 · **Status:** Proposed — awaiting owner approval (local implementation only)
**Companion:** `MAGICLY_CREDITS_IMPLEMENTATION_AUDIT.md` (evidence), `MAGICLY_CREDITS_PRICING_MODEL.csv` (verified rates)

---

## Guiding constraints

1. Main repository/worktree is the source of truth. No staging copies, no parallel ledger, no parallel balance system.
2. Existing central ledger (`ai_credit_ledger`, `credit_grants`, reserve/settle/refund RPCs, `guardAiAccessAndReserve`) is extended — never bypassed or duplicated.
3. Numeric prices and quotas in the CSV remain **proposed/inactive** until the owner signs off after Phase A produces measured usage.
4. Every phase has an acceptance gate; P0 financial-integrity items precede all UX/pricing work.
5. No SQL on any real database without separate explicit owner approval; no commit/push/deploy inside phases unless separately authorized.

---

## Phase A — Provider registry + cost metering (P0, first)

**Why first:** all pricing downstream depends on measured units. Today TTS/STT/OCR/images/research emit **zero** usage events; `PROVIDER_COST_RATES` is all-null (`lib/ai/pricing-config.ts:48`).

1. Populate a versioned provider-cost registry in `lib/ai/pricing-config.ts` (rates from the CSV's verified column, each with source URL + effective date + model id). Hardcode nothing into call sites.
2. Extend `ai_usage_events` capture (or its writer helper) to record billable units per service:
   - TTS: chars, model tier · STT: seconds/minutes, model · OCR: pages, engine · Images: model, resolution, count · Research: Tavily credits, summary model · Chat: already token-metered.
   - Capture from provider responses where returned (ElevenLabs character counts, AssemblyAI audio_duration, Tavily credits used, OpenRouter usage object); estimate + label `estimated:true` only where providers omit usage.
3. Record `pricing_version` + `cost_usd_est` in every event.

**Files:** `lib/ai/pricing-config.ts`, transcription/image-generator/openrouter/tavily/ocr helpers, usage-event writer.
**Tests:** unit-capture per provider (mocked), registry completeness (every route's model resolves to a registry entry), null-rate fails loud (no silent zero-cost).
**Gate:** every billable route emits an event with units > 0 in CI; `PROVIDER_COST_RATES` fully non-null.

## Phase B — Unified wallet / source-lot completion (P1)

1. Add rollover cap to `grant_monthly_credits` body: cap subscription-lot balance at one extra monthly grant (100/1,000/2,400 per draft) before granting; unchanged behavior otherwise.
2. Add nullable ledger fields: `pricing_version`, `cost_usd_est`, `cost_usd_actual`, `units_json`. No parallel ledger; all existing rows valid (nullable).
3. Keep purchased-credits-never-expire and FEFO spend as-is (already verified).

**Deliverable:** one migration file, prepared only. Applied nowhere without explicit owner approval.
**Tests:** grant with balance over cap grants only the difference (or nothing per policy choice); existing 24/24 concurrency + idempotency suites still green; rollback = drop columns.

## Phase C — Dynamic pricing engine (P1, depends on A)

1. Pricing table keyed by (feature, model) with effective-dated versions; `reserve` snapshots the version into the reservation/ledger.
2. `credits = ceil(cost_usd × safety / allowance_usd_per_credit)` computed server-side only; allowance + safety configurable with audit trail.
3. Per-service refund policy documented: full refund of unused reservation on failure; settle actual; refund exactly once (existing guarantees extended to media services).

**Gate:** two price versions produce different Credit costs for the same operation, and historical rows keep their original version.

## Phase D — Reserve → provider → settle/refund across all routes (P0, parallel-ready)

1. Image Studio `/api/ai/image`: integrate reservation **in addition to** existing premium gate + Redis limit + daily quota; de-duplicate so an operation is never counted by both systems; on failure of either system, no provider call. Implement per `MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md`.
2. Fallback chains: when the primary fails and fallback provider has a different price, **re-check/re-reserve against fallback pricing** before invoking it; if insufficient, fail instead of silently upgrading cost (this closes the 295%-of-revenue fallback exposure).
3. Audit all 37 guarded routes for: reserve-before-provider (P0-1 contract), single settle, refund-once, idempotency key propagation.
4. Wire un-wired services (research events, OCR external-only metering, per owner decision #12: local extraction stays free).
5. NVIDIA embeddings: leave dead; add a registry assertion that no route can call an unpriced model.

**Gate:** concurrency suite (existing C1–C7 harness) extended with media routes: no double-settle, no refund-without-reserve, no provider call on reserve failure — including fallback paths.

## Phase E — Plan grants, quotas, entitlements, rollover (P1)

1. Plan config (Free/Pro/Ultra): monthly Credits grant + feature quotas + entitlements from the CSV **proposal** section, marked inactive until sign-off.
2. STT: included monthly minutes per plan (15/60/180 provisional); extra minutes require explicit user confirmation before Credits spend.
3. Images: small included quota; extras Credits-only. 4K excluded from included quotas (abuse ceiling $91/mo/user otherwise).
4. Eco chat daily fair-use: **owner decision required** — current 100/250/day exceeds the 30% budget if Groq free tier is lost (audit §5.4). Present options: lower quotas / stricter model mix / accept higher ratio.
5. Expiry messaging + rollover display in dashboard from grant lots.

**Gate:** entitlement matrix tests per plan; guest/Free/Pro/Ultra enforcement server-side only.

## Phase F — Admin pricing/quota controls with audit trail (P2)

Admin-only CRUD for pricing versions and plan quotas, every change versioned + attributed; kill-switch per service (disable without deploy).

## Phase G — UI pre-action estimate, confirmation, receipt (P2)

1. Pre-action Credit estimate from the active pricing version (where deterministic).
2. Explicit confirmation for Credits spend above included quota (STT extra minutes, extra images, premium TTS).
3. Post-action receipt: units, Credits charged, pricing version.
4. Dashboard accuracy: displayed balance/usage from ledger + events only — extends the existing dashboard-reconciliation tests.

## Phase H — Reconciliation, alerts, abuse controls (P1/P2)

1. Automated pending-reservation reconciler per `MAGICLY_RECONCILIATION_DESIGN.md` (362 evidenced / 287 human-review queues; **no auto-refund of the 649 backlog without the human-review path**).
2. Alerts: zero-cost events, negative balance, refund duplicates, fallback-rate spikes, per-user cost ceilings.
3. Abuse: 4K image Credits-only, per-day provider-cost ceiling per user, guest limits fail-closed (already done in P0 closure — regression-protect it).

## Phase I — Full regression / concurrency / security validation (final)

1. Full credit/billing/guard suites + PostgreSQL harness (Migration 167 tests 29/29 must remain green).
2. Real-DB permission tests (anon/authenticated/service_role) before any production application.
3. Concurrency matrix: parallel identical idempotency keys, provider-fail-after-reserve, provider-success-but-settle-fail, timeout, DB outage → fail-closed.
4. Staging C1–C7 concurrency plan execution (`MAGICLY_STAGING_CONCURRENCY_PLAN.md`) before pricing activation.
5. Final audit: every billable route → reservation → event → ledger row traceable end-to-end.

---

## Sequencing & dependencies

```
A (metering) ──► C (pricing engine) ──► E (grants/quotas) ──► G (UI)
      │                                    ▲
      ├─► D (route wiring) ────────────────┤
      │                                    │
B (wallet lots, independent) ──────────────┘
H (reconciler) independent, after D for media routes
I (final gates) last
```

P0 subset: A + D. B and C before any numeric activation.

## Rollback & observability

- All migrations additive/nullable; rollback = column drop / policy revert; no data rewrites.
- Every pricing change versioned and reversible; kill-switch per service.
- Observability: dashboard of cost/user/day by provider, pending-reservation age histogram, fallback-invocation rate.

## Test matrix summary (acceptance gates)

| Area | Test class | Existing | New |
|---|---|---|---|
| Reserve contract | guard unit | ✅ 90 credit tests | fallback re-price cases |
| Idempotency | concurrency harness | ✅ 24/24 | media routes |
| Rate limits | fail-closed | ✅ | — |
| Metering | unit-capture | ❌ | all media providers |
| Pricing versions | engine | ❌ | version snapshat/audit |
| Grants/rollover | RPC tests (real PG) | ✅ 29/29 (167) | rollover cap |
| Plan entitlements | matrix | ❌ | per plan |
| Dashboard accuracy | reconciliation | partial | credits = ledger invariants |
| Permissions | anon/auth/service | ✅ | regression in 167 suite |
