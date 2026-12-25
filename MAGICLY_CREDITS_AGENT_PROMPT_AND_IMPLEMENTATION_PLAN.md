# Agent Task — Magicly Unified Credits Pricing & Implementation Readiness

## Mission

Work in the existing main Magicly project/repository only. Audit the current implementation and prepare a safe, evidence-backed implementation plan for the approved unified Credits wallet and feature-specific pricing model.

The owner has approved the **architecture**, not final numeric prices or production changes.

## Owner-approved decisions

1. One unified spendable Credits wallet for all services.
2. Each feature/model has a separate price based on actual provider cost, measured usage, and safety margin.
3. Subscription plans grant monthly Credits plus separate quotas and feature entitlements.
4. Purchased Credits never expire when a subscription ends.
5. Subscription Credits roll over up to one additional monthly grant.
6. Spend older/expiring eligible Credits first while retaining source provenance.
7. Reserve before provider execution; settle actual usage; refund unused reservation and failures exactly once.
8. TTS premium uses Credits; economical TTS can be included where genuinely available.
9. STT has plan-based monthly included minutes; extra minutes may be paid with Credits after clear user confirmation.
10. Image generation includes a small plan quota; extra images use Credits.
11. Free AI has generous daily fair-use limits; advanced/Ultra models have fair quotas.
12. OCR should prefer local extraction/OCR where technically viable; external OCR is metered.

## Inputs

Read these design files first:
- `MAGICLY_CREDITS_PRICING_AND_UNIT_ECONOMICS.md`
- `MAGICLY_CREDITS_PRICING_MODEL.csv`

If the files are not present, stop and report that rather than recreating from assumptions.

## Hard safety boundaries

- Do not use Staging as a second development project. Main repository/worktree is the source of truth.
- Do not assume branch, HEAD, working tree, or prior agent state. Inspect them first.
- Preserve all user changes, untracked files, worktrees, branches, and concurrent work.
- No destructive reset/clean/checkout/rebase or broad formatting.
- No production SQL, migrations applied to any remote database, balance changes, subscription changes, provider-account changes, secret changes, Vercel changes, commit, push, merge, or deployment.
- Do not activate the proposed numeric prices or quotas.
- Do not modify code or database in this task. Audit and produce a plan only. Ask the owner for a separate approval before implementation.
- Never print secrets, tokens, private document contents, or user data in reports.

## Phase 0 — Establish exact project state

1. Confirm repository root is the existing Magicly main project (`C:/Desktop/smart-study-assistant` in the user's environment).
2. Record branch, HEAD, `git status --short`, existing worktrees, and untracked files.
3. Confirm the repo remote is the intended Magicly repo; do not change it.
4. Identify current pricing, plan grants, credit ledger, quota, reserve/settle/refund, and usage-metering implementations.
5. Do not switch branches or alter files while establishing state.

## Phase 1 — Read-only architecture and route audit

Trace all user-facing and internal paths that can incur cost, including at minimum:
- `/api/ai`, `/api/unified-ai`, `/api/ai/generate`, `/api/ai/image`, `/api/ai/image-gen`
- Image Studio / FLUX routes
- TTS `/api/voice/speak`
- STT lecture transcription / AssemblyAI
- OCR `/api/analyze-file` and any OCR.space integration
- file/lecture analysis, lesson content, chat, embeddings/RAG
- web research/search tools
- agent action runner and any fallback/provider routing

For each path, report:
- feature and route/function entry point
- provider and exact model/alias
- fallback chain and whether fallback changes cost
- billable units available (tokens, chars, seconds/minutes, pages, images/resolution)
- where provider usage is returned and whether captured
- current Credits reservation, settlement, refund, idempotency key
- quota/entitlement checks and whether server-enforced/atomic
- failure paths, retries, timeouts, duplicate requests, streaming behavior
- whether actual provider cost can be reconstructed
- tests covering the behavior and missing cases

Search the full repository for:
- `PROVIDER_COST_RATES`, `CREDIT_CONVERSION`, `credit-pricing`
- `ai_usage_events`, `ai_credit_ledger`, `reserve_ai_credit`, `settle`, `refund`
- `consume_service_quota`, `ai_service_usage_daily`
- provider names: AssemblyAI, ElevenLabs, OCR.space, FLUX, Groq, OpenRouter, Gemini, NVIDIA
- all route/provider call sites, not only the paths listed above.

## Phase 2 — Verify provider costs

For each provider/model:
1. Find the official current pricing page and exact SKU/model/region/unit.
2. Compare with actual account invoices/usage exports if available locally or through approved connected tools. Do not sign in, alter accounts, or expose secrets.
3. Distinguish list price, free-tier allowance, committed/volume price, and actual billed price.
4. Record effective date, currency, unit, source URL, confidence, and unresolved assumptions.
5. For free tiers, record quotas/rate limits and label cost as subsidized/limited—not guaranteed zero.
6. For OCR.space, obtain exact plan and effective per-page economics; if not available, mark unknown and do not invent a Credits price.
7. For dynamic LLM costs, capture input/output token rates, cached-token rates if applicable, image/vision rates, audio rates, tool charges, and model version.
8. For image models, capture dimensions/resolution and any asynchronous/polling costs.
9. Verify FX assumption from a current reliable source only for scenario conversion; keep provider costs denominated in provider billing currency.

No web/provider/account prices should be hardcoded into code during this audit.

## Phase 3 — Financial model

Use the supplied CSV as a draft, not as authority. Correct all prices using:

`credits = ceil((actual_provider_cost_usd * safety_factor) / reference_cost_allowance_usd_per_credit)`

Draft reference inputs:
- FX: 54 EGP/USD (planning assumption; verify current before owner review)
- Pro: 149 EGP/month (proposal)
- Ultra: 349 EGP/month (proposal)
- Free/Pro/Ultra grants: 50 / 500 / 1,200 Credits
- target provider-cost budget: 30% of paid subscription revenue
- safety factor: 1.25
- draft reference allowance: $0.0016 per Credit

Calculate and show:
- cost per service unit and Credits/unit
- typical Pro, heavy Pro, typical Ultra, media-heavy Ultra, Free cohort, and abuse/stress scenarios
- AI/provider cost as percentage of revenue
- provider cost by service, provider, and model
- sensitivity at FX ±10%, provider prices +20%, usage +50%, and free-tier loss
- maximum financial exposure allowed by quotas/rate limits
- effect of rollovers and purchased Credits
- payment fees, taxes, refunds, infrastructure costs as separate known/unknown lines

Do not claim profitability from assumed values. If inputs are missing, show a range and state what must be measured.

Important sanity check: the previous 300/900 STT minute proposal was too aggressive for paid AssemblyAI economics. The current draft 15/60/180 minute quotas are only provisional; recompute them after verifying provider rates and total plan budget.

## Phase 4 — Wallet and ledger design review

Confirm whether the current ledger can safely represent:
- one spendable wallet
- separate source lots (subscription, purchased, promotional, refunds)
- expiry/rollover and one-month cap
- oldest eligible balance spend order
- exact refund source restoration
- reservation and settlement idempotency under concurrency
- dynamic pricing version snapshots
- actual provider cost vs Credits charged
- reconciliation and pending reservation recovery

Do not add parallel balances or a second ledger. If existing schema cannot support source-lot accounting, propose the smallest compatible migration and explain backfill/rollback. Do not write or apply it.

Check whether current `ai_credit_ledger` and reserve/refund RPCs can implement these semantics without breaking existing grants, purchases, subscriptions, and historical rows.

## Phase 5 — Proposed implementation plan

Produce a phased plan with dependencies, risk, files/routes, tests, and acceptance criteria:

A. Provider registry and cost metering  
B. Unified wallet/source-lot accounting (only if missing)  
C. Dynamic pricing engine (versioned and effective-dated)  
D. Reserve → provider → settle/refund integration across all routes  
E. Plan grants, quotas, entitlements, rollover  
F. Admin pricing/quota controls with audit trail  
G. UI pre-action estimate, confirmation, post-action receipt, balance/quota accuracy  
H. Reconciliation, alerts, abuse controls, kill switches  
I. Full regression/concurrency/security validation

Prioritize P0 security/financial integrity first. Avoid large refactors where existing central ledger/services can be extended.

## Required deliverables

Create/update only local documentation/report files (no app code, migrations, tests, env, or DB):
1. `MAGICLY_CREDITS_IMPLEMENTATION_AUDIT.md`
   - exact repo state
   - route/provider inventory
   - current vs missing accounting
   - official price verification table and citations/URLs
   - unit economics and scenarios
   - security/financial risks ranked P0–P3
2. `MAGICLY_CREDITS_IMPLEMENTATION_PLAN.md`
   - phased implementation steps
   - files/modules likely to change
   - dependencies and sequencing
   - test matrix and acceptance gates
   - rollback and observability plan
3. `MAGICLY_CREDITS_PRICING_MODEL.csv`
   - verified current rates and source/effective date
   - formulas and draft Credits/unit
   - plan quotas and scenarios
   - unknown values left explicitly blank/unknown, never invented

## Final response format

Report:
- exact repo/branch/HEAD and whether worktree was clean (do not assume)
- what was inspected
- number of provider routes/services audited
- what rates were verified vs unknown
- current architecture gaps and risk levels
- scenario results and margin caveats
- deliverable paths
- tests run (documentation-only; do not claim application tests)
- explicit statement: no code/DB/production/pricing/commit/push/deploy changes were made
- recommended next approval request, scoped to local implementation only

Stop if the project root is ambiguous, the repo has unexpected concurrent modifications that make safe audit impossible, or any required provider account access would need an unapproved change. Ask the owner rather than guessing.
