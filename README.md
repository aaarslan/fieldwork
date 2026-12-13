# Fieldwork

**An interactive applied-AI reference workbench for inspecting, verifying, and challenging multi-agent investigations.**

**Live sandbox (zero API keys):** https://fieldwork.arslan-abdallah-3e4.workers.dev

Fieldwork is a full-stack reference implementation built with TypeScript, React 19, React Flow (`@xyflow/react`), `@dagrejs/dagre`, Zod 4, the OpenAI Agents SDK (`@openai/agents`), and Cloudflare Workers. Everything in the public sandbox runs client-side with **zero API keys** and **zero inference spend**.

![Fieldwork overview with weekly onboarding completion trend](docs/screenshots/landing-1440-light.png)

## Why This Exists

When a product metric drops right after a release, the hard engineering problem is untangling overlapping confounders without letting an LLM invent numbers or overclaim causality.

Fieldwork models a deterministic synthetic B2B SaaS incident (**Kestrel**, a fictional company) where a genuine `v4.18.0` feature-flag regression (`auth.sso_redirect_v2` breaking Microsoft Entra SSO) collides simultaneously with:
- a paid-social acquisition surge shifting cohort mix (`-5.1 pp` of the `-9.1 pp` headline decline),
- a client SDK retry bug duplicating `signup_completed` events,
- an internal QA test-account spike,
- cosmetic pricing and checklist changes with zero true effect,
- unlinked helpdesk tickets sharing duplicate company names, and
- prompt-injection directives embedded inside support ticket text.

![Fieldwork investigation canvas in dark theme showing the Entra canary observation and SQL inspector](docs/screenshots/workspace-1440-dark.png)

## What Makes the System Interesting

- **Deterministic analytics outside the model:** Agents propose hypotheses and pick tests, never compute math in prose. Every analytical tool executes a typed `QuerySpec` (`src/analysis/query.ts`) returning citable `obs-*` records with exact denominators, Wilson 95% intervals, Newcombe Method 10 difference intervals, direct channel x plan standardization, and an inspectable SQL equivalent.
- **Cohort-bound deterministic verification:** After synthesis, `src/verify/` independently verifies `obs-*` citations, binds percentages, percentage-point shifts, fractions, and confidence intervals to their named cohort arms (rejecting reversed directions, swapped groups, or mismatched denominators), enforces causal-verb discipline, flags stale exports, and scans for prompt-injection adoption. Try breaking it live on `/evaluations` ("Make one number lie").
- **Real client-side counterfactual recomputation:** Removing a data source (such as deployment and flag records), disabling signup deduplication, or changing completion (`7d / 14d / 21d`) and comparison (`2w / 4w`) windows re-executes the real `QuerySpec` engine and deterministic verifier in the browser and updates every verdict and recommendation posture live.
- **Measured multi-run evaluations, failures included:** A 28-run evaluation suite (`7` adversarial/edge variants x `2` architectures x `2` repetitions) compares the 5-stage orchestrated workflow against a single-agent baseline under identical 40-tool budgets, reporting tool-budget exhaustion, numeric misses, latency, and token usage transparently on `/evaluations`.

## Quick Start

Requires **Node.js >= 24** and **pnpm 12.5.1**.

```sh
pnpm install --frozen-lockfile
pnpm check          # typecheck + eslint + vitest + production build + pack sha256/gzip check
pnpm dev            # start Vite frontend (public sandbox works with zero API keys)
```

To run the full browser and accessibility test suite locally:

```sh
pnpm exec playwright install chromium webkit
pnpm test:e2e
```

## Public Replay vs. Protected Live Mode

- **Public mode (default and Cloudflare deployment):** Runs with zero credentials against committed recorded model runs (`public/data/runs/`) and the compact Kestrel data pack (`public/data/main.json`, `256.6 KB` gzip). All counterfactual recalculations and the verifier lab run deterministically in the browser.
- **Protected live mode (local operator setup):**
  1. Copy `.dev.vars.example` to `.dev.vars` (gitignored).
  2. Set `OPENAI_API_KEY`, `FIELDWORK_OPERATOR_TOKEN_SHA256` (SHA-256 hex of your bearer token), and optionally `OPENAI_MODEL`.
  3. Run `pnpm build && pnpm dev:worker`, then visit `/live` or `POST /api/live/runs` with `Authorization: Bearer <token>`.
  4. On deployments without secrets, `/api/live/runs` returns `HTTP 503 live_not_configured`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm generate` | Deterministically regenerate all 7 synthetic packs and `.truth.json` files |
| `pnpm check-pack` | Verify pack SHA-256 integrity, determinism, and `< 450 KB` gzip budget |
| `pnpm check` | TypeScript (`tsc -b`), ESLint, Vitest, Vite build, and pack integrity check |
| `pnpm test:e2e` | Playwright E2E across Chromium, WebKit, Mobile Chrome + `@axe-core/playwright` |
| `pnpm screenshots` | Capture reference PNGs to `docs/screenshots/` |
| `pnpm record` | Record fresh orchestrated/baseline runs (requires `OPENAI_API_KEY`; optional `OPENAI_MODEL`) |
| `pnpm evals` | Run live evaluation suite across all 7 variants x 2 architectures x 2 reps |

## Documentation

- [Architecture & Trust Boundaries](docs/ARCHITECTURE.md)
- [Synthetic Ground Truth & Seeds](docs/GROUND_TRUTH.md)
- [Evaluation Methodology & Measured Results](docs/EVALUATION.md)
- [Security & Data Boundaries](docs/SECURITY.md)
- [Engineering Case Study](docs/CASE_STUDY.md)

## Scope

Fieldwork is an interactive applied-AI reference workbench built on synthetic data for fictional company **Kestrel**, not a general-purpose production BI platform. Recorded runs and evaluations characterize observed behavior on these fixtures (`28` eval runs + `2` recorded `main` runs) rather than generalized model accuracy.

## License

[MIT](LICENSE)
