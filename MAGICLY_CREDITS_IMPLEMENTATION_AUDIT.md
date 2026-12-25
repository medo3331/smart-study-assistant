# Magicly — Unified Credits Implementation Audit

**Version:** 1.0 · **Date:** 5 Dec 2026 · **Status:** Read-only audit, awaiting owner approval to implement
**Scope:** Provider/cost inventory, metering gaps, ledger capability, verified pricing, unit economics, ranked risks
**Boundary:** Documentation only. No code, DB, pricing, env, commit, push, or deploy changes were made.

---

## 1. Exact Repo State (Phase 0 — verified, not assumed)

| Item | Value |
|---|---|
| Root | `C:/Desktop/smart-study-assistant` |
| Remote | `github.com/medo3331/smart-study-assistant.git` (unchanged) |
| Branch | `feat/community-c1-discovery` |
| HEAD at audit start | `8d1c0cc13aca318bc7303633f21448f022fd0dac` |
| HEAD at audit end | `b296a17ea6ca01e0d0c73ffa5c21f96b13934295` (advanced by concurrent sessions: c26/c27 feature commits — untouched by this audit) |
| Working tree | Not clean: ~86 entries (prior repair-session changes + scratch evidence files). All preserved; none modified. |
| Worktrees | 84 existing, untouched |
| Untracked scratch (evidence from prior rounds) | `.scratch-phase3.cjs`, `.scratch-usage-agg.cjs`, `.scratch-credit-fns.cjs`, `.scratch/credit-fns-live.sql`, others — retained |

Inputs confirmed present before starting:
- `MAGICLY_CREDITS_PRICING_AND_UNIT_ECONOMICS.md` (owner-approved architecture: unified wallet, per-feature pricing, grants 50/500/1200, rollover cap one month, safety 1.25, allowance $0.0016/Credit, `credits = ceil(cost × 1.25 / 0.0016)`)
- `MAGICLY_CREDITS_PRICING_MODEL.csv` (draft — treated as draft, corrected below)

---

## 2. Route / Provider Inventory (Phase 1)

37 user-facing and internal routes call the central guard `guardAiAccessAndReserve` (`lib/ai/ai-credit-guard.ts`, contract `{ok:true, refId} | {ok:false, response}`); 6 files call reserve/settle/refund RPCs directly; 3 call `consume_service_quota`.

### 2.1 Services with reservation wired

| Service | Entry point(s) | Provider chain | Reserved? | Metered? |
|---|---|---|---|---|
| Chat / teaching / agent | `/api/ai`, `/api/unified-ai` + 35 guarded routes | Groq gpt-oss-120b/20b, qwen3.8-27b; fallback Gemini 3 Flash proxy | ✅ | Text tokens only |
| Quiz / exam / curriculum | guarded routes | same | ✅ | Text tokens only |
| Web research | research tool inside unified AI | Tavily basic (1 credit/query) + Groq 20b summary | ✅ | No events |
| STT | lecture transcription | ElevenLabs scribe_v2 → Groq whisper-large-v3-turbo → **AssemblyAI (no model param — bills per plan default)** → Deepgram nova-2 (`lib/ai/transcription.ts:208-226`) | ✅ | No events |
| TTS | `/api/voice/speak` | ElevenLabs → Groq fallback | ✅ | No events |
| Image generation | `/api/ai/image-gen` (post-P0-2), `/api/unified-ai` media branch | OpenRouter `flux.2-pro`, seedream-4.5; pollinations; SDXL; gemini image (`lib/ai/image-generator.ts`, `openrouter-image.ts`) | ✅ | No events |

### 2.2 Services partially / not wired

| Service | Entry point | Provider | Status |
|---|---|---|---|
| Image Studio | `/api/ai/image` | FLUX via OpenRouter + premium gate + Redis rate limit + daily quota | **Has its own quota system; NOT linked to central credit ledger** (P0 closure task 6 plan exists: `MAGICLY_IMAGE_STUDIO_ACCOUNTING_PLAN.md`) |
| OCR | `/api/analyze-file` | **ocr.space, hard cap 6 pages/PDF** + free local `unpdf` (`lib/extract-text.ts:78`) | Local extraction free; ocr.space costed per plan, not metered per event |
| File processing | `/api/analyze-file` | local unpdf/pdf-parse | Free (CPU) — no Credits needed |
| Embeddings | defined, **no callers found** | NVIDIA embed model declared with zero invocation sites | Dead config — do not price until used |

### 2.3 Metering gaps (confirmed, measured)

- `ai_usage_events` records **text tokens only**: 1,646 events / 119 users since October. Measured averages: chat 1,621 in / 554 out; exam 1,413/1,466; curriculum 756/1,221; quiz 120/139; slides 802/2,347.
- **Zero usage events for TTS, STT, OCR, images, web research** — no chars, minutes, pages, or image counts are captured anywhere.
- `PROVIDER_COST_RATES` and `CREDIT_CONVERSION` are **all null** (`lib/ai/pricing-config.ts:48`) — the pricing file is a shell.
- `ai_credit_ledger` metadata does not carry pricing version, actual provider cost, or billable units.
- Provider usage responses (tokens/chars/seconds) are mostly discarded after the call — the single biggest blocker to per-feature pricing. **Phase A (metering) must precede pricing activation.**

---

## 3. Current vs Missing Accounting (Phase 4)

The existing central ledger (`ai_credit_ledger` + `credit_grants` + reserve/settle/refund RPCs) already provides:

| Requirement (owner decisions) | Status | Evidence |
|---|---|---|
| One spendable wallet | ✅ | `SUM(delta)` semantics, unique wallet lock |
| Source lots (subscription/purchased/promo/refund) | ✅ partial | `credit_grants.source`, `expires_at`, `remaining`; FEFO spend with `grant_consumptions` rows; refund restores in reverse — proven under 24/24 concurrency tests |
| Reserve before provider; settle actual; refund unused once | ✅ | `reserve_ai_credit` → `settle_ai_credit` → `refund_ai_credit`, idempotency via unique index; guard contract fixed in P0-1 |
| Purchased credits never expire | ✅ | purchased grants carry null expiry |
| Rollover cap (one extra month) | ❌ **missing** | `grant_monthly_credits` grants flat amount without checking remaining balance |
| Oldest-eligible-first spend | ✅ | FEFO order in reservation consumption |
| Pricing version snapshot per transaction | ❌ **missing** | no pricing_version column/metadata field |
| Actual provider cost vs Credits charged | ❌ **missing** | no cost_usd in ledger metadata |
| Reconciliation / pending-reservation recovery | ⚠️ partial | design exists (`MAGICLY_RECONCILIATION_DESIGN.md`: 362 evidenced / 287 human-review); no automated reconciler job |

**Smallest compatible migration (proposed, NOT written/applied):** add nullable `pricing_version`, `cost_usd_est`, `cost_usd_actual`, `units_json` to `ai_credit_ledger` metadata (or columns); add rollover-cap logic inside `grant_monthly_credits` body (compare remaining subscription-lot balance against cap before granting); backfill = none required (all new fields nullable). No parallel ledger, no schema break, rollback = column drop.

---

## 4. Verified Provider Pricing (Phase 2 — official sources, Dec 2026)

Prices denominated in provider billing currency (USD). FX reference for scenario conversion only: **USD/EGP = 53.92** (TradingEconomics, 4 Dec 2026) — owner draft of 54 is sound; FX must never be hardcoded in code.

| Service | Provider / Model | Verified rate | Unit | Source & date | vs draft CSV |
|---|---|---|---|---|---|
| STT | AssemblyAI Universal-2 | **$0.15** | /hour | AssemblyAI pricing page, Nov 2026 | matches |
| STT | AssemblyAI Pro | **$0.21** | /hour | same | matches |
| STT fallback | Groq whisper-large-v3-turbo | not separately verified (free-tier subsidized) | /hour | Groq, Nov 2026 | labeled subsidized |
| TTS | ElevenLabs Flash/Turbo | **$0.04** | /1k chars | ElevenLabs official, Dec 2026 | draft said $0.05 → **corrected** |
| TTS | ElevenLabs Multilingual v2/v3 | **$0.08–0.10** | /1k chars | ElevenLabs official; **source conflict** between pages | draft $0.08 → keep range, flagged |
| Images | FLUX 3 (bfl.ai) Klein 768 | **$0.008** | /image | bfl.ai pricing, Dec 2026 | matches |
| Images | FLUX 3 Image 768 / 1K / 2K / 4K | **$0.041 / $0.048 / $0.100 / $0.607** | /image | same | matches exactly |
| Images | **flux.2-pro via OpenRouter (what the repo actually calls)** | **$0.03/MP → ≈$0.0315** per 1MP image | /image | OpenRouter, Dec 2026 | **different model than CSV FLUX-3 rows** |
| Chat | Groq gpt-oss-120b | **$0.15 in / $0.60 out** | /1M tokens | Groq, 19 Nov 2026 | corrected |
| Chat | Groq gpt-oss-20b | **$0.075 / $0.30** | /1M tokens | same | corrected |
| Chat | Groq qwen3.8-27b | **$0.80 / $4.00** | /1M tokens | same | new |
| Chat fallback | Gemini 3 Flash (proxy, model `gemini-3.6-flash` unpublished) | **$0.50 / $3.00** | /1M tokens | proxy listing | flagged: unpublished model |
| Web search | Tavily | Free 1k credits/mo; PAYG **$0.008/credit**; basic search = 1 credit | /search | Tavily official | matches |
| OCR | OCR.space | Free 25k req/mo; PRO $30/mo; PRO PDF $60/mo | plan | OCR.space official | **per-page economics UNKNOWN — left blank, not invented** |
| Embeddings | NVIDIA | declared, no callers | — | — | not priced (dead) |

**Verified vs unknown:** 13 rates verified with URLs/effective dates; OCR per-page cost, payment-processing fees, ElevenLabs Multilingual exact tier = unknown (kept blank/ranged).

---

## 5. Unit Economics (Phase 3 — computed with owner formula)

`credits = ceil(provider_cost_usd × 1.25 / 0.0016)`

### 5.1 Credits per unit (verified rates)

| Operation | Provider cost | Credits |
|---|---:|---:|
| Chat typical (measured tokens, Groq blend) | $0.000386 | 1 |
| Chat 8k-in/2k-out (120b) | $0.0024 | 2 |
| Quiz (qwen3.8-27b measured) | $0.00065 | 1 |
| Exam review (120b measured) | $0.00109 | 1 |
| STT Universal-2 /min | $0.00250 | 2 |
| STT Pro /min | $0.00350 | 3 |
| TTS Flash /1k chars | $0.040 | **32** (draft said 40 → corrected) |
| TTS Multilingual /1k chars | $0.080 | **63** (draft said 80 → corrected) |
| flux.2-pro 1MP image | $0.0315 | 25 |
| FLUX 3 Klein 768 | $0.008 | 7 |
| FLUX 3 Image 1K | $0.048 | 38 |
| FLUX 3 Image 4K | $0.607 | 475 |
| Web research (Tavily + 20b summary) | $0.00845 | 7 |
| OCR page | UNKNOWN | 1 (provisional, **not activated**) |

### 5.2 Scenarios (monthly provider cost; budgets: Pro $0.828, Ultra $1.939 @ 30% of revenue, FX 54)

| Scenario | Cost | % of Ultra revenue | Dominant driver |
|---|---:|---:|---|
| Typical Pro (100/day eco chat, 60 STT min, 30k eco TTS, 3 Klein imgs, 10 files) | $1.35 | — | **chat $1.16 if free tier lost** |
| Heavy Pro (2× typical + 100 advanced/mo + 30 research) | $3.06 | — | chat $2.31 |
| Typical Ultra (250/day eco chat, 180 STT min, 100k eco TTS, 5 imgs, 300 OCR pages) | $3.44 | **53%** (budget 30%) | chat $2.89 |
| Media-heavy Ultra (500k TTS chars + 100 imgs + 600 STT extra min → Credits) | $9.25 | — | credits-part $5.87 (prepaid, healthy) |
| Abuse/stress (max quotas: 250/day 120b chat + 4K images via 5/day cap + 180 Pro STT min) | **$96.22** | — | **4K images $91.05** |
| Free cohort (30/day chat, 15 STT min, 1 img, 10 OCR pages) | $0.39 | — | acceptable |

### 5.3 Sensitivity (typical Ultra)

| Shock | Cost | % of Ultra revenue |
|---|---:|---:|
| Baseline | $3.44 | 53% |
| Provider prices +20% | $4.13 | 64% |
| Usage +50% | $5.16 | 80% |
| All chat on Gemini 3 Flash fallback (paid) | **$19.09** | **295%** ← single worst case |

### 5.4 Margin caveats (must be stated, not hidden)

1. **The eco-chat daily quotas (100/250/day) exceed the 30% budget** once Groq's free tier is lost or exhausted: Ultra eco chat alone = $2.89/mo > $1.939 budget. Options: lower daily quota, enforce cheaper model mix, or accept higher AI-cost ratio as CAC. Owner decision required.
2. **Fallback chain is the margin killer**: Gemini 3 Flash fallback at paid rates = 295% of Ultra revenue. Rate-limit the fallback or reserve against fallback pricing.
3. **4K image abuse ceiling**: 5/day cap × $0.607 = $91/mo exposure per abusive user. Cap 4K by Credits per image (475 Credits makes it self-funding) or exclude 4K from any included quota (current draft already does — keep it).
4. Payment fees, taxes, refunds, infra = **UNKNOWN** (payment provider not audited) — separate line items required before any profitability claim. No profitability is claimed from these assumed values.
5. Rollover/purchased effect: included-quota cost is a deferred liability (only when consumed); purchased Credits are prepaid revenue with deferred provider cost — favorable.
6. **STT sanity check confirmed**: the earlier 300/900-minute proposal was untenable for paid AssemblyAI ($0.15/h paid). Draft 15/60/180 minutes recomputed: typical Ultra STT = $0.45/mo — fits budget with headroom. Keep 15/60/180 as provisional pending Phase-A measured minutes.

---

## 6. Security / Financial Risks (ranked)

| # | Risk | Level | Evidence / location |
|---|---|---|---|
| 1 | Image Studio (`/api/ai/image`) outside central ledger — double-counting risk with daily quota; no Credits reservation | **P0** | plan exists, integration pending |
| 2 | No metering of TTS/STT/OCR/images/research → per-feature pricing cannot be enforced or audited | **P0** | `ai_usage_events` text-only; 0 media events |
| 3 | Fallback chain can route to Gemini paid rates without reservation priced for it | **P0** | sensitivity: 295% of revenue |
| 4 | `PROVIDER_COST_RATES` all null → any pricing activation would divide by zero / default silently | **P1** | `lib/ai/pricing-config.ts:48` |
| 5 | Rollover cap absent in `grant_monthly_credits` | **P1** | live body snapshot `.scratch/credit-fns-live.sql` |
| 6 | No pricing-version snapshot → historical Credits cannot be explained/audited after price changes | **P1** | ledger schema |
| 7 | OCR per-page provider cost unknown → OCR Credits price must stay provisional | **P2** | OCR.space plan pricing only |
| 8 | ElevenLabs Multilingual tier ambiguity ($0.08–0.10) | **P2** | conflicting official pages |
| 9 | No automated pending-reservation reconciler (649 backlog analyzed, not settled) | **P2** | `MAGICLY_RECONCILIATION_DESIGN.md` |
| 10 | Gemini proxy model `gemini-3.6-flash` unpublished → price could change without notice | **P3** | proxy listing |

---

## 7. Tests Run

Documentation-only task: **no application tests claimed or run.** Repo state recorded twice (start/end) via git; Phase-3 arithmetic executed as a local scratch script (`.scratch-phase3.cjs`, retained as evidence); all figures reproducible from it.

---

## 8. Explicit Boundary Statement

No code was modified. No migrations written or applied. No database, balance, subscription, pricing, env, Vercel, or provider-account changes. No commit, push, merge, or deploy. No secrets or user data printed. The three deliverables are the only files this task touched.

**Recommended next approval:** local implementation only, ordered A→I per `MAGICLY_CREDITS_IMPLEMENTATION_PLAN.md`, starting with Phase A (provider registry + usage metering for TTS/STT/OCR/images/research), since every pricing decision downstream depends on measured units. Pricing values remain proposed/inactive until owner signs off the numbers.
