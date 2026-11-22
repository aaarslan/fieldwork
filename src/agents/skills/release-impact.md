# Skill: Release Impact & Quasi-Experimental Attribution

## Objective
Distinguish genuine software release regressions from coincidental launches using deployment timestamps, feature-flag rollout buckets, and control cohorts.

## Required Checks
1. **Inspect deployment and flag audit logs (T10, `list_deployments`, `list_flag_changes`):** Record exact UTC timestamps, targeting predicates, and rollout percentages.
2. **Exploit partial rollout windows (T5):** When a flag rolls out at 50% by deterministic hash bucket (`auth.sso_redirect_v2` during `2026-09-15..2026-09-21`), compare concurrent `flag_exposed=true` vs `flag_exposed=false` accounts within the affected IdP (`entra`).
3. **Causal standard:** Only use causal verbs ("caused", "drove", "due to") if the 50% rollout quasi-experimental Newcombe 95% interval strictly excludes 0 AND deployment/flag timing aligns.
4. **Test red herrings (T9):** If a marketing deploy or universal UI flag (`ui.onboarding_checklist_v3`) shipped at the same time, test an unaffected control cohort (non-SSO organic `self_serve`).
