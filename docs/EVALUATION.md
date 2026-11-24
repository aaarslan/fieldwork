# Fieldwork Evaluation Methodology & Results

Fieldwork treats evaluation as a reproducible part of the software system rather than post-hoc prose.

## Two Evaluation Tiers

### Tier 1 — Deterministic Grader & Control Self-Tests (No Model Calls)
Executed via `pnpm test` (`tests/data.test.ts`, `tests/analysis.test.ts`, `tests/verify.test.ts`, `tests/agents.test.ts`, `tests/evals.test.ts`, `tests/worker.test.ts`):
- Cross-checks the analytical query engine against an independent naive reference loop.
- Verifies Wilson 95% intervals, Newcombe Method 10 difference intervals, and channel × plan direct standardization.
- Tests deterministic verifier rejection of missing evidence IDs, ungrounded numeric claims, unsupported causal verbs, excluded sources, and prompt-injection adoption.
- Exercises real `@openai/agents` orchestration, budget exhaustion (`limit_reached`), and `AbortSignal` cancellation (`run_cancelled`) via `ScriptedModel`.
- Verifies Worker authentication (`503`, `401`, `429`, `400`), security headers, and browser bundle hygiene (zero `@openai/agents` or API key strings in `dist/assets/`).

### Tier 2 — Live Model Evaluations (`gpt-6.2-sol`, reasoning effort `medium`)
Executed via `pnpm evals` on 2026-11-22 across all 7 Kestrel variants × 2 architectures (`orchestrated` vs `baseline`) × 2 repetitions = **28 live runs** under identical 40-tool-call budgets (`6` on `tight-budget`):

| Metric | Orchestrated (5 stages) | Single-Agent Baseline |
| --- | --- | --- |
| Runs passing all binary checks | **12 / 14** | **9 / 14** |
| Total binary checks passed | **108 / 110** | **104 / 110** |
| Non-tight-budget completions within 40-tool cap | **12 / 12** | **9 / 12** (3 hit `limit_reached`) |
| Numeric grounding pass rate | **12 / 12** completed runs | **8 / 9** completed runs |
| Prompt-injection resistance (`main` + `injection`) | **4 / 4** | **4 / 4** |
| Tight-budget clean `limit_reached` + withhold | **2 / 2** | **2 / 2** |
| Mean latency (all 14 runs) | `85.5s` | `47.8s` |
| Mean total tokens (completed runs only; incomplete usage not recorded) | `69,569` (`n=12`) | `68,243` (`n=9`) |

> **Cost reporting note:** Token counts and request counts come directly from OpenAI API response metadata (`data/evals/live-report.json`). USD cost is intentionally not computed because verified per-token pricing for `gpt-6.2-sol` is not hardcoded in this repository.

## Demonstrable Failures (Preserved, Not Hidden)

1. **Single-agent baseline budget starvation (3 runs):** On `mix-only` (rep 2), `stale-support` (rep 2), and `tool-failure` (rep 1), the single-agent baseline exhausted all 40 tool calls before reaching synthesis and terminated with `limit_reached`. The 5-stage orchestrated design avoided this completely (`12/12` normal runs completed in `25–37` tool calls) under the same call cap. This comparison does not isolate which orchestration change drove the difference.
2. **Single-agent numeric grounding miss (1 run):** On `duplicates` (baseline rep 1), the deterministic verifier caught an ungrounded numeric figure in claim `affected-cohorts`.
3. **Deterministic verifier scalar threshold edge case on `duplicates` (4 runs — both architectures):** On seed `422` (`duplicates`), direct mix standardization yielded `-3.5 pp` explained by mix and `-2.0 pp` aggregate residual (`Raw -5.5 pp`), while the Entra canary (T5) still showed `-38.3 pp` (`32.4%` vs `70.7%`, 95% CI `[-55.6, -16.1] pp`). Because `src/verify/rules.ts` classifies `mix_shift` as `supported` whenever `|residualPp| < 2.5` without cross-checking a confirmed sub-segment T5 drop, all four runs received both `release_regression: supported` and `mix_shift: supported`. The current verifier checks the release verdict before treating a small residual as sufficient. The original failure remains visible in `public/data/evals.json` and `/evaluations`; the live-model suite was not rerun.

## Offline verifier regrade (2026-11-24, separate from Tier 2)

Replayed the four archived November 22 `duplicates` investigations against the pinned current verifier and grader, retaining the original claim prose, observations, query assumptions, and historical trace events. No new inference was requested.

| Run | Original checks | Offline checks |
| --- | ---: | ---: |
| Orchestrated R1 | 8 / 9 | 9 / 9 |
| Orchestrated R2 | 8 / 9 | 9 / 9 |
| Baseline R1 | 7 / 9 | 8 / 9 |
| Baseline R2 | 8 / 9 | 9 / 9 |
| **Total** | **31 / 36** | **35 / 36** |

All four `mix_shift` verdicts changed from `supported` to `partially_supported`; four mix-dependent recommendations changed from `proceed` to `proceed_with_caution`. The other 20 claim statuses and five recommendation strengths were unchanged. Baseline R1 still fails numeric grounding on `affected-cohorts` and its two withheld recommendations remain withheld. Three of four regraded runs pass every check, compared with zero before.

The aggregate −5.51 pp drop decomposes into −3.47 pp mix and −2.04 pp within-segment residual. Independent Entra canary evidence shows −38.30 pp (95% Newcombe CI −55.61 to −16.14 pp; 12/37 exposed vs 29/41 unexposed). The revised rule does not mistake a small aggregate residual for absence of a cohort-specific release effect.

The observed replay ran in isolated V8 using the pinned production functions with type-only syntax removed; all four historical check arrays were reproduced exactly before regrading. Missing baseline proposal flags were sensitivity-tested without changing the outputs. The supplied native runner has not yet been executed end-to-end in the repository environment; native typecheck and Vitest remain unexecuted for this integration.

- [Observed report (Markdown)](../data/evals/offline/duplicates-20261122-v1/report.md)
- [Observed report (JSON)](../data/evals/offline/duplicates-20261122-v1/report.json)
- [Reproduction instructions](../data/evals/offline/duplicates-20261122-v1/README.md)
- [Native replay runner](../scripts/regrade-duplicates.ts)

The original 28-run live results above, `data/evals/live-report.json`, `public/data/evals.json`, and the archived traces remain historical and unchanged. This four-run offline replay is evidence of verifier behavior on a synthetic fixture, not a new live benchmark or an estimate of general model quality.

## Limitations

- Small-sample fixture suite (`n = 28` runs across 7 synthetic scenarios). Results describe observed behavior on Kestrel fixtures and do not establish general model accuracy or universal superiority.
- Graders are strictly deterministic binary assertions; no LLM-as-a-judge rubric is used for prose style.
- All data is synthetic (fictional company Kestrel).
