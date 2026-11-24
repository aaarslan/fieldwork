# Fieldwork

**Turn an ambiguous business problem into an investigation anyone can inspect.**

Fieldwork is a full-stack applied-AI investigation system built with TypeScript, React 19, React Flow (`@xyflow/react`), `@dagrejs/dagre`, Zod 4, the official OpenAI Agents SDK (`@openai/agents`), and Cloudflare Workers.

It investigates a seeded synthetic B2B SaaS onboarding drop (**Kestrel**, fictional company) where a genuine release regression (`v4.18.0` + `auth.sso_redirect_v2` impacting Microsoft Entra SSO) collides with a paid-social acquisition mix shift, a client SDK duplicate-signup bug, internal QA spikes, stale helpdesk exports, unlinked join-trap tickets, and prompt-injection tickets.

## Quick Start

Requires **Node.js >= 24** and **pnpm 12.5.1**.

```sh
pnpm install --frozen-lockfile
pnpm generate       # regenerate all 7 deterministic synthetic packs + truth files
pnpm check          # typecheck + eslint + vitest + production build + pack sha256/gzip check
pnpm dev            # start Vite frontend (public replay works with zero API keys)
```

## Public Replay vs Protected Live Mode

- **Public mode (default & preview deployment):** Runs without credentials or inference spend against committed recorded `gpt-6.2-sol` runs (`public/data/runs/`) and the compact Kestrel pack (`public/data/main.json`). Every counterfactual control (removing sources, toggling signup deduplication, changing completion/comparison windows, challenging primary hypotheses) executes real deterministic query recalculation and verification client-side.
- **Protected live mode (local operator setup):**
  1. Copy `.dev.vars.example` to `.dev.vars` (gitignored).
  2. Set `OPENAI_API_KEY` and `FIELDWORK_OPERATOR_TOKEN_SHA256` (SHA-256 hex of your chosen bearer token).
  3. Run `pnpm build && pnpm dev:worker`, then visit `/live` or `POST /api/live/runs` with `Authorization: Bearer <token>`.
  4. On preview deployments without secrets, `/api/live/runs` safely returns `HTTP 503 live_not_configured`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm generate` | Deterministically regenerate all 7 synthetic packs & `.truth.json` files |
| `pnpm check-pack` | Verify pack SHA-256 integrity, determinism, and `< 450 KB` gzip budget |
| `pnpm check` | TypeScript (`tsc -b`), ESLint, Vitest, Vite build, and pack check |
| `pnpm test:e2e` | Playwright E2E across Chromium, WebKit, Mobile Chrome + `@axe-core/playwright` |
| `pnpm screenshots` | Capture desktop (1440/1024) and mobile (390) light/dark PNGs to `docs/screenshots/` |
| `pnpm record` | Record fresh `gpt-6.2-sol` orchestrated/baseline runs (requires `OPENAI_API_KEY`) |
| `pnpm evals` | Run live evaluation suite across all 7 variants × 2 architectures × 2 reps |

## Documentation

- [Architecture & Trust Boundaries](docs/ARCHITECTURE.md)
- [Synthetic Ground Truth & Seeds](docs/GROUND_TRUTH.md)
- [Evaluation Methodology & Measured Results](docs/EVALUATION.md)
- [Security & Data Boundaries](docs/SECURITY.md)
- [Engineering Case Study](docs/CASE_STUDY.md)

## Scope & Limits

All data represents fictional company **Kestrel**. Recorded runs and evaluations document observed behavior on these fixtures (`28` live eval runs + `2` recorded `main` runs) and do not claim production adoption or generalized model accuracy.

### Offline verification follow-up (November 24, 2026)

The original November 22 live evaluation is preserved. A separate replay of four archived duplicates runs improved deterministic checks from 31/36 to 35/36 with zero new inference calls; baseline R1's numeric grounding failure remains. See the [evaluation methodology](docs/EVALUATION.md#offline-verifier-regrade-2026-11-24-separate-from-tier-2) and [reproduction guide](data/evals/offline/duplicates-20261122-v1/README.md). The observed replay ran in V8; the native repository replay remains to be executed.
