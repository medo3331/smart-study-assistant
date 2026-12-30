# Phase 1 — Key Rotation Checklist

> Scope: environment-secret cleanup (root env files only). Variable **names only** —
> no secret values are recorded in this document.
>
> Why rotate: several env copies existed on disk (Vercel pull outputs and `.tmp`
> copies). Even where values were redacted placeholders or expired tokens, real
> keys in `.env.local` may have circulated the same way. Treat every key below
> as exposed until rotated. Rotation itself must be done by the project owner
> in each provider's external console — it cannot be done from this repo.

## Procedure (applies to every row)

1. Generate/rotate the key in the provider console listed in "Where".
2. Update `.env.local` (local) **and** the Vercel project environment
   (Production — and Preview if used), using the variable name only as guide.
3. Redeploy / restart the affected service, then verify the app loads and the
   affected feature works.
4. Delete any remaining local copies of old env files (see "Still on disk").

## P0 — Critical (rotate first)

| Variable name | Where to rotate | Severity / note |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → Project Settings → API | Bypasses Row Level Security; full data access. |
| `DATABASE_URL` | Supabase dashboard → Project Settings → Database (reset database password, then rebuild the connection string) | Direct Postgres access; was present in multiple Vercel pull copies. |
| `SUPABASE_SECRET_KEY` | Supabase dashboard → Project Settings → API | Newer secret-key type listed in `.env.example`; rotate if set anywhere. |
| `CRON_SECRET` | No provider — generate a new random value; update Vercel env + `.env.local` | Guards cron endpoints. |
| `NEXT_PUBLIC_GROQ_API_KEY` | Groq console (create new key, revoke old) |Found only in Vercel pull copies. A `NEXT_PUBLIC_` key is embedded in the client bundle — remove this variable entirely if present in Vercel; never expose a Groq key publicly. |
| `VAPID_PRIVATE_KEY` | No provider — generate a new VAPID key pair; update `NEXT_PUBLIC_VAPID_PUBLIC_KEY` to match | Push-notification signing key. |

## P1 — High (provider API keys, rotate in batches)

| Variable name | Where to rotate | Severity / note |
|---|---|---|
| `OPENAI_API_KEY` | OpenAI dashboard → API keys | Listed in `.env.example` only; rotate if set in any environment. |
| `GROQ_API_KEY`, `GROQ_API_KEY_1`, `GROQ_API_KEY_2`, `GROQ_API_KEY_3` | Groq console → API Keys | Four separate keys — rotate/revoke each. |
| `GEMINI_API_KEY` | Google AI Studio → API keys | Also review the typo alias `GEMINI_API_KEYY` found in Vercel copies — remove it. |
| `DEEPSEEK_API_KEY` | DeepSeek console → API keys | |
| `OPENROUTER_API_KEY` | OpenRouter console → Keys | |
| `NVIDIA_API_KEY` | NVIDIA build/API catalog console | |
| `ELEVENLABS_API_KEY`, `ELEVEN_LABS1`, `ELEVEN_LABS2` | ElevenLabs dashboard → Profile/API keys | Three names for the same provider — check for duplicates. |
| `ASSEMBLYAI_API_KEY` | AssemblyAI dashboard → Account/API keys | |
| `DEEPGRAM_API_KEY` | Deepgram console → API Keys | |
| `FAL_KEY` | Fal.ai dashboard → API keys | |
| `HF_TOKEN` | Hugging Face → Settings → Access Tokens | Revoke old token. |
| `OCR_SPACE_API_KEY` | OCR.Space account panel | |
| `PAIZA_API_KEY` | Paiza.io account/API page | |
| `POLLINATIONS_API_KEY` | Pollinations account/API page | |
| `FREEAI_API_KEY` | FreeAI provider account/API page | Identify provider from `.env.example` comments. |
| `zai` | Z.ai / GLM provider console → API keys | Lowercase name in `.env.local`; confirm provider before rotating. |
| `RESEND_API_KEY` | Resend dashboard → API Keys | Sends mail as the project; revoke old key. |
| `REPLICATE_API_TOKEN` | Replicate → Account settings → API tokens | Listed in `.env.example` only; rotate if set. |
| `STABILITY_API_KEY` | Stability AI → Account/API keys | Listed in `.env.example` only; rotate if set. |
| `YOUTUBE_API_KEY`, `YOUTUBE_DATA_API_KEY` | Google Cloud console → APIs & Services → Credentials | Two names — check whether both are live keys. |

## P2 — Verify / lower urgency

| Variable name | Where | Severity / note |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_URL` | Supabase dashboard → Project Settings → API | Anon key is public by design (RLS protects data). Rotate only if the project itself is compromised; check RLS policies instead. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Generated locally with `VAPID_PRIVATE_KEY` | Public half of the pair — update together with the private key. |
| `VERCEL_OIDC_TOKEN` | Vercel → Project → Settings → Environment Variables / OIDC | Short-lived token from `vercel env pull`; the Aug 2026 copies are expired. No rotation needed — just do not store pulled copies on disk. |
| `VERCEL_GIT_COMMIT_MESSAGE` and other `VERCEL_*` metadata | — | Non-secret Vercel build metadata; ignore. |

## Still on disk — needs owner decision (not deleted)

These files were **kept** because they are not literal duplicates of `.env.local`
and/or contain variable names not present in `.env.local`. The owner should
confirm they hold nothing needed, then delete them locally:

| File | Why kept | Owner action |
|---|---|---|
| `.env.vercel.live` | 3 variable names not in `.env.local` (`GEMINI_API_KEYY`, `NEXT_PUBLIC_GROQ_API_KEY`, `VERCEL_GIT_COMMIT_MESSAGE`) | Confirm not needed → delete. Rotate `NEXT_PUBLIC_GROQ_API_KEY` if it was ever a real key in Vercel. |
| `.env.vercel.prod.full` | Same 3 unique names as above | Confirm not needed → delete. |
| `.env.vercel.prod.tmp` | Same 3 unique names (values are placeholder/empty, but names are unique) | Confirm not needed → delete. |
| `.env.vercel.prod2.tmp` | Same 3 unique names (values are placeholder/empty, but names are unique) | Confirm not needed → delete. |
| `.env.vercel.real` | Only `VERCEL_OIDC_TOKEN` (expired Aug 2026 pull); not in the approved-delete pattern | Confirm → delete. |
| `.env.vercel.elevenlabs` | Only `ELEVEN_LABS1`, `ELEVEN_LABS2`, `ELEVENLABS_API_KEY` — values identical to `.env.local`, but file is not a literal duplicate | Confirm → delete. |

> Note: in the Vercel pull copies, most provider values appear as the same
> short redacted placeholder (identical length across many variables), so the
> only genuinely distinct value in them is each pull's `VERCEL_OIDC_TOKEN`.
> This does **not** reduce the need to rotate the real keys in `.env.local`.

## Already removed during cleanup

- `.env.local.broken-backup` — only `VERCEL_OIDC_TOKEN`; no unique variable names vs `.env.local`.
- `.env.vercel.tmp` — only `VERCEL_OIDC_TOKEN`; no unique variable names.
- `.env.vercel.pull.tmp` — only `VERCEL_OIDC_TOKEN`; no unique variable names.
- `.smoke-credentials.json` — smoke-test account keys only
  (`email`, `password`, `userId`, `needsConfirmation`, `planId`); untracked test data.

`.gitignore` already covered `.env*` (with `!.env.example`) and
`.smoke-credentials.json` — no change was needed there.
`.env.example` (tracked) and `.env.local` (active local env) were kept.
