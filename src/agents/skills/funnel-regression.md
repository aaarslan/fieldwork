# Skill: Funnel Regression & Cohort Analysis

## Objective
Diagnose an aggregate onboarding completion drop without falling for mix shifts, instrumentation duplicates, or internal QA noise.

## Required Checks
1. **Metric contract first:** Confirm the exact metric definition (`get_metric_definition`) before querying. Use `dedupSignups: true`, `excludeInternal: true`, `windowDays: 14`.
2. **Baseline vs post comparison (T1):** Compare pre-release (`2026-08-17..2026-09-13`) against post-release (`2026-09-15..2026-10-12`) and inspect the weekly trend (`cohort_week`).
3. **Separate mix shift from within-segment drops (T2, T3):** Break down by `plan` and `channel`. Run direct standardization (`mixAdjust: true` via T3) to measure how many percentage points acquisition mix explains versus the residual within-segment shift.
4. **Isolate affected cohorts (T4, T6):** Segment SSO-required accounts by `idp` (`entra`, `okta`, `google`) and locate the exact funnel stage (`stage_conversion`) where accounts stall.
5. **Audit instrumentation confounders (T8, T9):** Check raw vs deduplicated signup denominators (`dedupSignups: false`), internal QA spikes (`is_internal`), and clean non-SSO organic controls to test universal UI/pricing changes.
