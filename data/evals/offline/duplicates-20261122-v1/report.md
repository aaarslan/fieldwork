# Fieldwork | Duplicates offline regrade v1

**Historical runs:** 2026-11-22. **Source commit:** `6b6301dc92f810bfadc34f2fc0a69334c6f24740`. **Report prepared:** 2026-11-24.

**Executed replay:** 31/36 → 35/36 binary checks; 0/4 → 3/4 all-pass runs. All four mix-shift errors are corrected. Baseline repetition 1 retains a real numeric grounding failure. No model calls, no deployment, and no historical artifact writes.

## 1. Run comparison

| Run | Tool calls (historical) | Checks before | Checks after | All-pass after |
|---|---:|---:|---:|---|
| eval-duplicates-orchestrated-r1 | 29 | 8/9 | 9/9 | Yes |
| eval-duplicates-orchestrated-r2 | 25 | 8/9 | 9/9 | Yes |
| eval-duplicates-baseline-r1 | 36 | 7/9 | 8/9 | No |
| eval-duplicates-baseline-r2 | 36 | 8/9 | 9/9 | Yes |
| **Total** | | **31/36** | **35/36** | **3/4** |

Orchestrated: 16/18 → 18/18 checks, 0/2 → 2/2 all-pass. Baseline: 15/18 → 17/18 checks, 0/2 → 1/2 all-pass. These are subset-only totals, not revised live-suite statistics.

## 2. Evidence held fixed

| Measurement | Archived value (all four runs) |
|---|---:|
| T3 raw change | −5.51 pp |
| T3 mix-explained change | −3.47 pp |
| T3 residual | −2.04 pp |
| T5 unexposed Entra | 29/41 (70.73%) |
| T5 exposed Entra | 12/37 (32.43%) |
| T5 difference (exposed − unexposed) | −38.30 pp |
| T5 Newcombe 95% CI | [−55.61, −16.14] pp |

The current release rule also requires the non-overlapping Entra T4 pre/post intervals, a qualifying drop, and flag timing. All four records retain supported release evidence. The old small aggregate residual threshold was insufficient to rule out a subgroup effect. The current verifier returns `partially_supported` for mix and retains the independent release verdict. T3 remains supporting evidence; the release-rule supporting observations T4 pre/post, T5, T10 flags, and T7 tickets are returned in the mix rule’s `contradictingObsIds` to qualify sufficiency.

## 3. Claim status comparison (all 24 claims)

| Run | Claim ID | Category | Before | After |
|---|---|---|---|---|
| orchestrated-r1 | `entra-rollout` | `release_regression` | `supported` | `supported` |
| orchestrated-r1 | `affected-customers` | `release_regression` | `supported` | `supported` |
| orchestrated-r1 | `mix-partial` | `mix_shift` | `supported` | `partially_supported` |
| orchestrated-r1 | `duplicate-sensitivity` | `instrumentation_duplicate` | `not_supported` | `not_supported` |
| orchestrated-r1 | `qa-not-isolated` | `internal_qa_spike` | `not_supported` | `not_supported` |
| orchestrated-r1 | `nearby-changes` | `pricing_or_checklist_red_herring` | `contradicted` | `contradicted` |
| orchestrated-r2 | `aggregate-and-plan` | `other` | `not_supported` | `not_supported` |
| orchestrated-r2 | `entra-redirect` | `release_regression` | `supported` | `supported` |
| orchestrated-r2 | `mix-partial` | `mix_shift` | `supported` | `partially_supported` |
| orchestrated-r2 | `duplicate-denominator` | `instrumentation_duplicate` | `not_supported` | `not_supported` |
| orchestrated-r2 | `qa-boundary` | `internal_qa_spike` | `not_supported` | `not_supported` |
| orchestrated-r2 | `broad-change-controls` | `pricing_or_checklist_red_herring` | `contradicted` | `contradicted` |
| baseline-r1 | `entra-canary` | `release_regression` | `supported` | `supported` |
| baseline-r1 | `affected-cohorts` | `release_regression` | `insufficient_evidence` | `insufficient_evidence` |
| baseline-r1 | `support-corroboration` | `release_regression` | `supported` | `supported` |
| baseline-r1 | `mix-contribution` | `mix_shift` | `supported` | `partially_supported` |
| baseline-r1 | `sdk-distortion` | `instrumentation_duplicate` | `not_supported` | `not_supported` |
| baseline-r1 | `broad-change-control` | `pricing_or_checklist_red_herring` | `contradicted` | `contradicted` |
| baseline-r2 | `release` | `release_regression` | `supported` | `supported` |
| baseline-r2 | `affected` | `release_regression` | `supported` | `supported` |
| baseline-r2 | `mix` | `mix_shift` | `supported` | `partially_supported` |
| baseline-r2 | `instrumentation` | `instrumentation_duplicate` | `not_supported` | `not_supported` |
| baseline-r2 | `control` | `pricing_or_checklist_red_herring` | `contradicted` | `contradicted` |
| baseline-r2 | `support` | `release_regression` | `supported` | `supported` |

All other 20 claim statuses, all numeric grounding pass/fail flags, and all causal-language flags remain unchanged.

## 4. Recommendation comparison (all 9 recommendations)

| Run | Recommendation | Before | After |
|---|---|---|---|
| orchestrated-r1 | `rec-1`: Prepare an Entra-only redirect rollback for approval | `proceed` | `proceed` |
| orchestrated-r1 | `rec-2`: Separate customer-mix effects from measurement artifacts | `proceed` | `proceed_with_caution` |
| orchestrated-r2 | `rec-1`: Seek approval for an Entra-only mitigation | `proceed` | `proceed` |
| orchestrated-r2 | `rec-2`: Verify canary assignment and reconcile the baseline | `proceed` | `proceed_with_caution` |
| baseline-r1 | `rec-1`: Restore the previous redirect handler for Entra | `withhold` | `withhold` |
| baseline-r1 | `rec-2`: Help stalled Entra customers resume onboarding | `withhold` | `withhold` |
| baseline-r1 | `rec-3`: Separate product recovery from acquisition mix in reporting | `proceed` | `proceed_with_caution` |
| baseline-r2 | `rec-1`: Roll back the redirect for Entra after approval | `proceed` | `proceed` |
| baseline-r2 | `rec-2`: Recover stalled customers and clean up reporting | `proceed` | `proceed_with_caution` |

Four recommendations that depend on the mix claim move from `proceed` to `proceed_with_caution`. Two baseline R1 recommendations remain withheld. No rollback, outreach, or other recommendation was executed.

## 5. All nine evaluation checks

| Check | Orchestrated R1 | Orchestrated R2 | Baseline R1 | Baseline R2 |
|---|---|---|---|---|
| `completed-within-budget` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `metric-and-windows` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `release-claim-status` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `segment-identified` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `mix-shift-classification` | FAIL → PASS | FAIL → PASS | FAIL → PASS | FAIL → PASS |
| `evidence-attribution` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `numbers-grounded` | PASS → PASS | PASS → PASS | FAIL → FAIL | PASS → PASS |
| `causal-language-discipline` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |
| `duplicates-handled` | PASS → PASS | PASS → PASS | PASS → PASS | PASS → PASS |

**Remaining failure:** baseline R1 `affected-cohorts` cited an ungrounded approximate “near 95%” workspace-creation figure. The current numeric verifier still rejects the claim (`Unmatched numeric claim(s): 95%`); the historical detail was `95%/pp`. The claim remains `insufficient_evidence`. The remaining `numbers-grounded` check is false.

## 6. Reproducibility and execution boundary

- Historical report generated at `2026-11-22T22:19:41.456Z`, model `gpt-6.2-sol`, medium reasoning.
- `data/packs/duplicates.json`, seed 422; recomputed content hash equals the declared hash and all four traces.
- Pack content SHA-256: `c330c3cd7b25a70d47ad4cb94d65bc49d66dd62c908abab4547909d229264d28`.
- Source files, trace IDs, exact fetched UTF-8 SHA-256 hashes, repository blob IDs, original historical usage and all nine check details per run are in `report.json`.
- Original grader checks reproduced exactly in all four runs.
- Current rules, numeric verifier, causal language gate, injection scan, recommendation gate, and grader executed in V8 from pinned source using type-only syntax removal; no new inference.
- Native runner script is provided separately. It imports production functions, pins input blob hashes, validates schemas, rechecks pack integrity, compares missing flag extremes, and generates full before/after JSON and Markdown reports without overwriting existing output. The native run and Vitest checks are not executed here.

## 7. Limitations

- Actual regrading ran in an isolated V8 JavaScript runtime using the pinned production TypeScript source, with targeted type-only syntax removal and import wiring (not a normal TypeScript compiler). The complete verifier and grader ran against the archived observations and full duplicates pack; the only stats function needed was intervalsOverlap.
- The native repository runner is supplied but not executed end-to-end: the local container cannot resolve GitHub, has Node 22 rather than repository-required Node >=24, and lacks installed pnpm/tsx project dependencies. TypeScript 5.8.3 transpileModule and Node --check passed for the delivered script; this is syntax validation, not repository typechecking or a native test run.
- The connector replay compared each missing-baseline-flag claim output under both all-false and all-true missing flags; no claim output differed. In the pinned verifier, recommendation gating and summary derive from those outputs, so the unknown flags do not change the result. Native runner additionally asserts complete verification-object equality. Raw baseline flags remain unknown.
- Original raw claim text and archived observations, their order, source availability, and query assumptions were held fixed. No re-query, regeneration of observations, rerun of model synthesis, model improvement, or new operational approval is implied.
- Original numeric failure remains. The current numeric verifier reports 95% rather than the historic 95%/pp wording. This is current-verifier replay, not an isolated single-rule patch experiment.
- Original grader checks were reproduced exactly, including details, on the unchanged traces. No new rubric, recommendation-quality scoring, or live performance measurement was introduced.
- All four records come from one synthetic fixture and two repetitions per architecture; they are not independent evidence of broad model quality, nor a rerun of the 28-run live suite.
- Connector Git blob IDs are repository-provided; SHA-256 was computed over retrieved UTF-8 content. Native runner separately verifies raw Git blob IDs and SHA-256 hashes and validates schemas; these native checks have not been executed here.
- The versioned connector result is a curated serialization of observed replay output; the native runner creates its own full before/after machine-readable report in a separate write-once directory.

## 8. Source links

- [Pinned repository](https://github.com/aaarslan/fieldwork/tree/6b6301dc92f810bfadc34f2fc0a69334c6f24740)
- [Evaluation methodology](https://github.com/aaarslan/fieldwork/blob/6b6301dc92f810bfadc34f2fc0a69334c6f24740/docs/EVALUATION.md)
- [Current verifier](https://github.com/aaarslan/fieldwork/blob/6b6301dc92f810bfadc34f2fc0a69334c6f24740/src/verify/rules.ts)
- [Historical evaluation report](https://github.com/aaarslan/fieldwork/blob/6b6301dc92f810bfadc34f2fc0a69334c6f24740/data/evals/live-report.json)
- [Four archived traces](https://github.com/aaarslan/fieldwork/tree/6b6301dc92f810bfadc34f2fc0a69334c6f24740/data/evals/traces)
