# Fieldwork — Engineering Case Study

## The Operational Problem

When a key SaaS funnel metric drops after a release, the hardest part is rarely drawing a line chart. The hard part is untangling overlapping stories before engineering rolls back the wrong change or marketing pauses the wrong campaign.

Fieldwork models that exact situation for **Kestrel**, a fictional B2B SaaS company whose 14-day onboarding completion rate drops `-9.1 pp` (`49.6%` to `40.6%`) after `v4.18.0`. Three plausible explanations collide at once:
1. A paid-social acquisition surge tripled lower-converting self-serve signups, genuinely explaining `-5.1 pp` of the headline drop.
2. Client SDK `4.18.0` shipped a brief retry bug duplicating `signup_completed` events, alongside 64 internal QA test accounts and cosmetic pricing/checklist launches.
3. Behind the noise, `auth.sso_redirect_v2` rolled out to 50% of SSO accounts on Sep 15 and 100% on Sep 22, breaking Microsoft Entra `identity_configured` redirects (`-42.0 pp` in the concurrent 50% canary week, 95% Newcombe CI `[-59.1, -19.2] pp`).

## Engineering Decisions & Tradeoffs

### 1. Deterministic calculations outside the model
Models propose hypotheses and choose tests, but they never compute rates, confidence intervals, or standardized aggregates in prose. Every analytical call goes through typed `QuerySpec` execution (`src/analysis/query.ts`), returning citable `obs-*` records with exact denominators, Wilson 95% intervals, Newcombe difference intervals, and a readable SQL equivalent.

**Tradeoff:** Restricting agents to structured read-only tools prevents free-form arbitrary SQL exploration, but it makes every observation deterministically reproducible in the browser for zero-cost counterfactual recomputation.

### 2. Disjoint parallel specialists vs a single generalist
The orchestrated workflow runs five code-driven stages using `@openai/agents`: Coordinator → parallel Product Data + Operational Evidence investigators (`Promise.all`) → Independent Challenger → Synthesis → Independent Deterministic Verifier.

During development, our first live `gpt-6.2-sol` orchestrated run hit the 40-tool budget because both parallel investigators called overlapping tests and repeated dataset descriptions. Partitioning `run_named_test` into disjoint tool subsets (`T1–T6, T8` for Product Data; `T7, T10, T11` for Operational; `T9` falsification control for Challenger) brought orchestrated runs down to `25–37` tool calls with `12/12` normal-budget completions, compared to `9/12` for the single-agent baseline (which hit `limit_reached` three times under the same 40-tool cap).

**Tradeoff:** Orchestration runs longer on average (`85.5s` vs `47.8s` across all 14 runs, since multi-stage calls serialize coordinator → parallel investigators → challenger → synthesis) and uses comparable tokens on completed runs (`69.6k` across 12 completed orchestrated runs vs `68.2k` across 9 completed baseline runs; aborted runs have no recorded token total), in exchange for higher completion reliability and cleaner separation of responsibilities.

### 3. Independent deterministic verification
Synthesis output is treated as a proposal, not ground truth. After synthesis completes, `src/verify/` checks every claim for valid `obs-*` IDs, exact numeric grounding (within `0.25 pp`), causal-verb discipline (restricting causal claims to supported quasi-experimental T5 evidence), stale source exports, and prompt-injection adoption from untrusted support tickets.

Real testing surfaced two subtle verifier lessons:
- Parallel execution initially allowed `obs-t7-exposed` (`metric: "ticket_rate"`, `groupBy: "flag_exposed"`) to land in the observation list before `obs-t5-canary` (`metric: "onboarding_completion"`), causing the rule matcher to evaluate ticket rate instead of completion rate until constrained explicitly by metric/test ID. The original sequence 99 recorded `withhold`; the corrected deterministic rule was applied offline to the same observations, producing the stored replay recommendation `proceed`. The event log was not rewritten.
- On the `duplicates` eval variant (seed 422), aggregate mix-adjusted residual landed at `-2.0 pp` (just inside the scalar `2.5 pp` threshold) even though T5 confirmed a `-38.3 pp` Entra drop—so the revised verifier now checks for a supported cohort-specific effect before treating mix as sufficient. Historical grades remain unchanged.

### 4. Interactive evidence canvas with stable layout and real counterfactuals
The React Flow graph is derived strictly from the validated `InvestigationRecord`, laid out once with `@dagrejs/dagre` (left-to-right) so playback scrubbing reveals nodes by recorded `seq` with zero layout jumps. Removing a source or toggling signup deduplication re-runs `recomputeRecord()` client-side against `public/data/main.json`, updating every observation, claim verdict, and recommendation posture live. On viewports below `760px`, Fieldwork defaults to an accessible Narrative reading flow instead of shrinking a desktop graph onto a phone screen.

### 5. Preserve what a recommendation depends on
The evidence walk reads recorded or recomputed observations for the overall drop, mix adjustment, concurrent rollout, and control. Selecting another explanation can run an additional check, but cannot replace the registered prerequisites for the original action. Missing observations and missing prerequisite claims fail closed. Numeric verification distinguishes rates from percentage-point changes, checks explicit signs and directional phrasing against which named group is being compared to which, binds rates, counts, denominators, and Wilson intervals to their cited group, and binds confidence intervals to their cited arm or comparison direction even when no rate or difference is stated next to the interval. It is not a general evaluator of arbitrary statistical prose.

The November 22 recording and live evaluation grades remain historical artifacts. These subsequent verifier changes were checked deterministically and in the local replay, not by rerunning the paid evaluation suite.

## Remaining Limits
- Synthetic single-company dataset (Kestrel); not a production customer deployment.
- Public preview runs replay-only by design (`POST /api/live/runs` returns `503` without local server secrets).
- Small evaluation sample (`28` live runs across `7` scenarios); results document fixture behavior rather than generalized model accuracy.
