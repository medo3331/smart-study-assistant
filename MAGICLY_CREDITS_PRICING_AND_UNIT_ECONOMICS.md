# Magicly — Credits Pricing & Unit Economics
**Version:** 1.0-draft  
**Date:** 2026-12-06  
**Status:** Architecture approved; all numeric prices and quotas are proposals pending provider verification and owner approval.

## 1. Executive decision

Magicly uses **one unified Credits wallet**. Every paid feature consumes from the same spendable balance. Each feature/model has its own price, determined by its measured provider cost, expected platform overhead, and a safety margin.

The subscription does not create separate TTS/STT/image wallets. It grants:
1. Monthly subscription Credits.
2. Feature entitlements and quotas (e.g. included STT minutes).
3. Access to models/features according to plan.

Purchased Credits remain valid after subscription cancellation. Subscription Credits roll over up to one additional month's grant. Spend eligible balances oldest-first while preserving source and expiry metadata.

**This document does not authorize code, database, production pricing, or deployment changes.**

## 2. Commercial assumptions (editable)

| Input | Draft value | Notes |
|---|---:|---|
| USD/EGP planning FX | 54 EGP/USD | Editable planning assumption only; refresh before pricing approval |
| Pro monthly price | 149 EGP | Proposal, not approved for sale |
| Ultra monthly price | 349 EGP | Proposal, not approved for sale |
| Free monthly grant | 50 Credits | Proposal |
| Pro monthly grant | 500 Credits | Proposal |
| Ultra monthly grant | 1,200 Credits | Proposal |
| AI/provider cost budget | 30% of subscription revenue | Target for expected usage, not a guarantee |
| Pricing safety factor | 1.25 | Adds 25% over estimated direct provider cost |
| Reference cost allowance | $0.0016 / Credit | Approximate conservative allowance derived from Pro/Ultra assumptions |
| Subscription rollover cap | 1 extra monthly grant | Free 100; Pro 1,000; Ultra 2,400 |
| Purchased Credits expiry | Never | Unless law/payment policy requires otherwise |
| Promotional Credits | Configurable expiry | Must be disclosed at grant time |

### Reference cost allowance derivation

Using the editable FX assumption:
- Pro: `149 / 54 * 30% / 500 = $0.001656` target provider-cost budget per granted Credit.
- Ultra: `349 / 54 * 30% / 1200 = $0.001616`.
- Use `$0.0016` as a conservative rounded reference for this draft.

This is a **cost-budgeting unit**, not a cash redemption value and not a promise that every plan member consumes their entire grant.

## 3. Pricing formula

For metered provider-backed operations:

`credits = ceil((measured_provider_cost_usd * safety_factor) / reference_cost_allowance_usd_per_credit)`

Where:
- `measured_provider_cost_usd` comes from actual provider/model pricing and measured units (tokens, characters, seconds, pages, images).
- `safety_factor` defaults to 1.25 in this proposal.
- `reference_cost_allowance_usd_per_credit` defaults to $0.0016 and must be centrally configurable.
- Add a minimum operation charge only where justified by platform overhead; do not double-charge fixed overhead.
- For variable-token AI requests, calculate from actual input/output tokens and model-specific rates. If usage is unavailable, reserve a conservative estimate and settle/refund after provider response.
- For multi-step operations, sum all provider calls and tool charges before applying the formula.
- Cache hits/local processing may have zero provider cost; do not charge as if an external provider was called.

**Important:** Never hardcode one price for all models in a family. Model aliases, provider fallback, context size, image resolution, audio duration, and output size can change cost.

## 4. Proposed per-feature pricing schedule

These are starting values calculated from the assumptions above, rounded for usability. Verify current provider price sheets and actual provider billing before activation.

| Feature / model class | Billing unit | Draft Credits | Pricing notes |
|---|---:|---:|---|
| Economical AI chat | Request, token-metered | 0 within fair-use entitlement | Free/low-cost route only; fair-use limits and provider caps still apply |
| Advanced AI chat | Request, token-metered | Dynamic; estimate 3–5 only for typical requests | Must compute from model + input/output tokens; 3–5 is not a universal fixed price |
| Large-context / premium AI | Request, token-metered | Dynamic | Reserve estimate; settle actual cost |
| File/lecture analysis | Operation | Dynamic; initial UX estimate 3–8 | Include extraction, embeddings, vision, and all model calls; size-aware |
| Web research | Operation | Dynamic; initial UX estimate 5–10 | Count search/tool calls and model tokens; avoid charging twice for bundled AI |
| AssemblyAI Universal-2 STT | Audio minute | 2 / minute | Reference input $0.15/hour; verify contract/volume rates |
| AssemblyAI Pro STT | Audio minute | 3 / minute | Reference input $0.21/hour; verify current model and billing |
| ElevenLabs Flash/Turbo TTS | 1,000 characters | 40 / 1k chars | Reference input $0.05/1k chars |
| ElevenLabs Multilingual TTS | 1,000 characters | 80 / 1k chars | Reference input $0.10/1k chars |
| OCR.space / external OCR | Page | 1 / page provisional | Must verify actual plan, page limits, and whether API calls are billable |
| FLUX 3 Klein 768 | Image | 7 / image | Reference input $0.008/image |
| FLUX 3 Image 768 | Image | 32 / image | Reference input $0.041/image |
| FLUX 3 Image 1K | Image | 38 / image | Reference input $0.048/image |
| FLUX 3 Image 2K | Image | 80 / image | Reference input $0.10/image |
| FLUX 3 Image 4K | Image | 475 / image | Reference input $0.607/image; very expensive; premium-only or disable |
| Local PDF text extraction | Page/document | 0 Credits | Local processing; still subject to fair-use/resource limits |
| Local Tesseract OCR (if adopted) | Page | 0 Credits | Subject to CPU/storage fair-use limits; measure infrastructure cost |
| Free/economical TTS fallback | 1,000 characters | 0 within entitlement | Only if genuinely available and quality acceptable; apply provider rate limits |

### Price examples

At the draft rates:
- 10 minutes Universal-2 STT: 20 Credits.
- 10 minutes Pro STT: 30 Credits.
- 5,000 Flash/Turbo TTS characters: 200 Credits.
- 5,000 Multilingual TTS characters: 400 Credits.
- One FLUX 768 image: 32 Credits.
- One FLUX 4K image: 475 Credits.

These examples show why high-cost media must not be silently included without a small quota or a clear Credits confirmation.

## 5. Proposed plan entitlements

| Entitlement | Free | Pro | Ultra |
|---|---:|---:|---:|
| Monthly subscription Credits | 50 | 500 | 1,200 |
| Subscription Credit rollover cap | 100 | 1,000 | 2,400 |
| Economical AI chat | 30/day | 100/day | 250/day |
| Advanced model requests | 5/month | 100/month | 300/month |
| Web research operations | 3/month | 30/month | 100/month |
| Included STT minutes | 15/month | 60/month | 180/month |
| Economical TTS characters | 5,000/month | 30,000/month | 100,000/month |
| Included AI images | 1/month | 3/month | 5/month |
| External OCR pages | 10/month | 100/month | 300/month |
| Ultra model access | No / limited trial | Selected models | Best eligible models with fair-use caps |

**Quota rules:**
- Included quotas are entitlements, not separate wallets and not convertible to Credits.
- After an included quota is exhausted, the UI may offer Credits payment where enabled.
- Never automatically spend Credits after a quota ends without clear user notice/consent, except if the UI has clearly disclosed an opt-in setting.
- A quota must be enforced server-side, atomically, across all application instances.
- Failed operations must release/refund quota reservations when the provider was not successfully used.
- Free AI is not guaranteed free forever: provider free tiers can change or throttle. Maintain fallback and rate limits.

### STT cost sanity check

At Universal-2's reference $0.15/hour:
- Free 15 min: $0.0375 direct provider cost.
- Pro 60 min: $0.15.
- Ultra 180 min: $0.45.

At the Pro reference budget of approximately $0.828/month (30% of $149 converted at 54 EGP/USD), the proposed 60-minute Pro allowance uses about 18% of that AI budget before other features. At Ultra's approximately $1.939/month budget, 180 minutes uses about 23%. This is a planning estimate, not measured margin.

## 6. Unified wallet accounting rules

### Balance sources
Keep a single spendable balance view, but preserve ledger provenance:
- Subscription grant (period, plan, grant id, expiry/rollover metadata).
- Purchased Credits (non-expiring).
- Promotional/compensation Credits (explicit expiry policy).
- Refunds (must reference original reservation/settlement).

### Spend order
Recommended deterministic order:
1. Expiring promotional Credits, earliest expiry first.
2. Subscription Credits, oldest grant/period first.
3. Purchased Credits, oldest purchase first (never expire).

If the existing ledger cannot represent source lots safely, do not simulate this with a mutable cached balance. Audit and design a compatible ledger extension first.

### Reservation and settlement
1. Authorize feature/plan entitlement.
2. Check quota and available unified Credits.
3. Atomically reserve estimated Credits with idempotency key.
4. Call provider only after reservation succeeds.
5. Record actual provider/model/usage/cost.
6. Settle actual Credits; refund unused reservation.
7. On provider failure, refund reservation exactly once.
8. Reconcile pending reservations and provider usage asynchronously.

### Required ledger metadata
At minimum, each operation should be traceable to:
- `user_id`, `operation_id`, idempotency key, feature, route, provider, model.
- Input/output tokens or characters/audio seconds/pages/image resolution.
- Estimated cost USD, actual cost USD, FX snapshot if converted.
- Credits reserved, settled, refunded.
- Subscription/credit source lot and quota bucket.
- Status, timestamps, error classification, fallback chain.

Do not log user document/audio contents or provider secrets in financial telemetry.

## 7. Required metering before final approval

Existing historical audit reported text usage events, but insufficient metering for TTS/STT/OCR/images/web research and no verified provider invoices. Therefore:
- Add provider-usage telemetry for every provider-backed service.
- Capture actual model, provider, units, fallback, and provider-reported usage.
- Maintain versioned provider price registry with `effective_from`, currency, unit, and source URL.
- Store cost snapshots at operation time so later price changes do not rewrite history.
- Import provider invoices/usage exports monthly where available.
- Track cost per active user, subscriber, plan, feature, and operation.
- Flag abnormal consumption, free-tier exhaustion, and cost spikes.
- Do not assume free-tier cost is zero at scale; mark it as subsidized/limited.

## 8. Unit economics and stress scenarios

Use the CSV companion as the editable source for provider prices and per-unit Credits. The following scenarios must be calculated after the provider registry is verified:

1. **Typical Pro student:** text chat, 60 included STT minutes, included TTS quota, 3 images, moderate file analysis.
2. **Heavy Pro student:** 2x typical usage, frequent advanced models and research.
3. **Typical Ultra student:** 180 STT minutes, 5 images, premium model usage.
4. **Media-heavy Ultra:** high TTS, STT, and image consumption.
5. **Abuse/stress:** maximum allowed quotas plus repeated expensive model calls.
6. **Free cohort:** acquisition subsidy per active free user and provider free-tier capacity.
7. **Provider outage/fallback:** cost and quality when traffic shifts to paid fallback.

For each scenario report:
- Revenue net of payment fees/taxes/refunds (where known).
- Provider cost by feature and provider.
- Infrastructure cost allocation.
- Gross contribution and AI-cost/revenue ratio.
- Credits granted, spent, rolled over, purchased.
- Cost of unused included quotas and expiry breakage (do not rely on breakage for viability).
- Worst-case exposure under quotas and rate limits.

Do not claim profitability from assumed provider prices alone.

## 9. Admin controls and pricing governance

Admin-configurable, audited settings:
- Price per feature/model/unit and effective date.
- Provider cost registry and source.
- Safety factor and reference cost allowance.
- Plan grants, quotas, rollover caps, and entitlements.
- Feature kill switch / provider fallback policy.
- Per-user and global spend ceilings.

Changes must be versioned and audited. Existing settled operations retain the price snapshot used at the time. Never change a price retroactively.

## 10. Launch gates

Do not activate final prices until all are true:
- Provider price sheet verified from official current documentation/account invoices.
- Every billable route mapped to a feature/model and metered.
- Fallback chains measured and billed correctly.
- No provider call can bypass reservation/entitlement enforcement.
- Actual usage settles correctly; failure refunds once; duplicate operations are idempotent.
- Concurrency tests prove no overspend, double charge, negative balance, or quota race.
- Reconciliation finds no unexplained pending reservations.
- Admin price changes are audited and effective-dated.
- UI displays estimated Credits before expensive actions and actual charge after completion.
- Terms and plan descriptions clearly explain included quotas and additional Credits charges.

## 11. Approval status

**Approved architecture:** one unified wallet, feature-specific prices, separate plan quotas/entitlements, non-expiring purchased Credits, one-month subscription rollover cap, reserve/settle/refund.

**Not yet approved:** numeric prices, plan quotas, FX assumption, safety factor, monthly plan prices for sale, and any production code/database changes.

**Next owner decision:** review the draft numeric schedule after the agent verifies current provider rates, invoices, routes, and metering coverage.
