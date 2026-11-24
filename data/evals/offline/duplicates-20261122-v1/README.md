# Fieldwork duplicates offline regrade v1

This directory and its companion runner are additive and repository-relative. It contains the observed offline regrade of the four archived November 22, 2026 duplicates runs and a native TypeScript runner. Do not run `pnpm evals`: that is the live, paid evaluation path.

## Contents

- `scripts/regrade-duplicates.ts`: native, production-function replay runner.
- `data/evals/offline/duplicates-20261122-v1/report.json`: observed connector/V8 execution result; per-claim, per-recommendation and per-check comparisons and source hashes.
- `data/evals/offline/duplicates-20261122-v1/report.md`: human-readable observed result.

The observed result was executed using pinned repository source with type-only syntax removal in V8. The native runner has been transpile/syntax checked but not run in a complete local checkout. The observed replay did not change historical artifacts; this integration adds the runner, reports, and documentation.

## Reproduce on a machine with an existing Fieldwork checkout

Prerequisites: Node >=24, the repository-pinned pnpm and already installed dependencies matching the lockfile. Dependency preparation, if necessary, is a separate setup step; the replay itself makes no network or model calls. Do not run the live evaluator.

1. Use an isolated worktree of the commit that contains this runner and report. The runner pins computational inputs to `6b6301dc92f810bfadc34f2fc0a69334c6f24740`; it deliberately does not pin editorial documentation, which can be updated without altering the experiment.

2. Ensure the existing pinned dependencies are available in that worktree. If dependencies must be installed offline, use `pnpm install --offline --frozen-lockfile` with a populated pnpm store; it may fail if cached packages are missing. Neither dependency setup nor remote retrieval is part of the offline replay.

3. Run from the worktree root:

   ```sh
   env -u OPENAI_API_KEY pnpm exec tsx scripts/regrade-duplicates.ts
   env -u OPENAI_API_KEY pnpm exec tsx scripts/regrade-duplicates.ts --verify-existing
   ```

   The first command writes `data/evals/offline/duplicates-20261122-native-v1/report.json` and `report.md`. It refuses an existing directory; the second recomputes and verifies byte-identical reports on the same runtime without writing. The connector result stays in a different directory and is never replaced. The script refuses any pinned input hash mismatch, original grader discrepancy, missing/duplicated trace or proposal, unresolved baseline flag sensitivity, unexpected claim/check/recommendation drift, or historical input change. Its exit status indicates replay integrity, not that every archived run passes every check; baseline R1 is intentionally still a failure.

4. Separately run repository regression and type checks (not run in this session):

   ```sh
   env -u OPENAI_API_KEY pnpm exec vitest run tests/verify.test.ts tests/evals.test.ts
   pnpm typecheck
   ```

   Tests are separate from the replay. Do not interpret the delivered syntax check as a passing native test suite. Verify Git changes before committing anything: only the new native report directory should appear after running the integrated tool. Do not overwrite `data/evals/live-report.json`, `public/data/evals.json`, or the original traces.

## Expected result

31/36 → 35/36 checks, 0/4 → 3/4 all-pass. All four mix statuses change `supported` → `partially_supported`; four recommendations move `proceed` → `proceed_with_caution`; baseline R1 still fails `numbers-grounded` on `affected-cohorts`. The native report contains full snapshots, whereas the connector report is a curated observed comparison. Cross-runtime comparison should compare results and input hashes, not environment metadata or whole-file bytes.

## Replay design

Do not use `recomputeRecord` for this experiment. That function re-executes queries under merged/default assumptions and can alter windows, observations, and pairings. This tool preserves the exact archived evidence and input prose, reconstructs the original raw claims using recorded proposal flags where available, reinitializes recommendation strength as the original assembler did, and executes `verifyClaimsDeterministically` and `gradeInvestigationRun`. The baseline proposal payload omits the model's quasi-experimental flag; both missing-flag extremes are tested before accepting a result. Historical trace events, decisions and graph remain historical. No new live investigation record is emitted.
