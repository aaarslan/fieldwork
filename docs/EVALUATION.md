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
| Mean total tokens (all 14 runs; `0` recorded on aborted `limit_reached`) | `59,631` | `43,870` |

> **Cost reporting note:** Token counts and request counts come directly from OpenAI API response metadata (`data/evals/live-report.json`). USD cost is intentionally not computed because verified per-token pricing for `gpt-6.2-sol` is not hardcoded in this repository.

## Demonstrable Failures (Preserved, Not Hidden)

1. **Single-agent baseline budget starvation (3 runs):** On `mix-only` (rep 2), `stale-support` (rep 2), and `tool-failure` (rep 1), the single-agent baseline exhausted all 40 tool calls before reaching synthesis and terminated with `limit_reached`. The 5-stage orchestrated design avoided this completely (`12/12` normal runs completed in `25–37` tool calls) because Coordinator, Product Data Investigator, Operational Evidence Investigator, and Challenger operate over disjoint tool scopes.
2. **Single-agent numeric grounding miss (1 run):** On `duplicates` (baseline rep 1), the deterministic verifier caught an ungrounded numeric figure in claim `affected-cohorts`.
3. **Deterministic verifier scalar threshold edge case on `duplicates` (4 runs — both architectures):** On seed `422` (`duplicates`), direct mix standardization yielded `-3.5 pp` explained by mix and `-2.0 pp` aggregate residual (`Raw -5.5 pp`), while the Entra canary (T5) still showed `-38.3 pp` (`32.4%` vs `70.7%`, 95% CI `[-55.6, -16.1] pp`). Because `src/verify/rules.ts` classifies `mix_shift` as `supported` whenever `|residualPp| < 2.5` without cross-checking a confirmed sub-segment T5 drop, all four runs received both `release_regression: supported` and `mix_shift: supported`. We kept this failure visible in `public/data/evals.json` and `/evaluations` rather than overfitting thresholds to seed `422`.

## Limitations

- Small-sample fixture suite (`n = 28` runs across 7 synthetic scenarios). Results describe observed behavior on Kestrel fixtures and do not establish general model accuracy or universal superiority.
- Graders are strictly deterministic binary assertions; no LLM-as-a-judge rubric is used for prose style.
- All data is synthetic (fictional company Kestrel).
