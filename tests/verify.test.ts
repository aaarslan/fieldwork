import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { generatePackAndTruth } from "@/data/generator"
import { runNamedTest } from "@/analysis/tests"
import { verifyClaimsDeterministically, verifyNumbersAgainstObservations } from "@/verify/claims"
import { evaluateCategoryRule } from "@/verify/rules"
import { recomputeRecord } from "@/verify/recompute"
import type { InvestigationRecord, Observation, Recommendation } from "@/domain/schemas"

describe("deterministic claim verification and counterfactual recompute", () => {
  const { pack } = generatePackAndTruth("main")
  const collectMainObservations = (): Observation[] => [
    ...runNamedTest(pack, "T1").observations,
    ...runNamedTest(pack, "T2").observations,
    ...runNamedTest(pack, "T3").observations,
    ...runNamedTest(pack, "T4").observations,
    ...runNamedTest(pack, "T5").observations,
    ...runNamedTest(pack, "T6").observations,
    ...runNamedTest(pack, "T7").observations,
    ...runNamedTest(pack, "T8").observations,
    ...runNamedTest(pack, "T9").observations,
    ...runNamedTest(pack, "T10").observations,
    ...runNamedTest(pack, "T11").observations,
  ]

  const observations = collectMainObservations()
  const t5Obs = observations.find((o) => o.id === "obs-t5-canary")!
  const t4PostObs = observations.find((o) => o.id === "obs-t4-post")!
  const t3MixObs = observations.find((o) => o.id === "obs-t3-mix")!
  const t9PostObs = observations.find((o) => o.id === "obs-t9-post")!

  const sampleRec: Recommendation = {
    id: "rec-1",
    title: "Roll back auth.sso_redirect_v2 for Entra tenants",
    summary: "Mitigate Entra SSO redirect failures.",
    strength: "proceed",
    requiresClaims: ["claim-release"],
    nextSteps: ["Disable auth.sso_redirect_v2 for Entra tenants pending human sign-off."],
    unresolvedQuestions: ["Root cause of AADSTS50011 callback mismatch in Okta edge cases."],
    introducedAtSeq: 20,
  }

  it("does not let a small aggregate residual override a supported cohort effect", () => {
    const duplicatePack = generatePackAndTruth("duplicates").pack
    const duplicateObservations = (["T3", "T4", "T5", "T10"] as const)
      .flatMap((test) => runNamedTest(duplicatePack, test).observations)
    const mix = evaluateCategoryRule("mix_shift", duplicateObservations, duplicatePack)

    expect(evaluateCategoryRule("release_regression", duplicateObservations, duplicatePack).status).toBe("supported")
    expect(mix.status).toBe("partially_supported")
    expect(mix.contradictingObsIds).toContain("obs-t5-canary")
    expect(evaluateCategoryRule("mix_shift", duplicateObservations, duplicatePack, new Set(["deployments_flags"])).status).toBe("supported")
  })

  it("does not confuse rates, signed changes, denominators, paired arms, or confidence intervals", () => {
    const t1PostObs = observations.find((o) => o.id === "obs-t1-post")!
    const check = (text: string, cited: Observation[] = [t5Obs]) =>
      verifyNumbersAgainstObservations(text, cited).passed

    expect(check("Entra completion fell by 42.0 pp from 64.9% (24/37) to 22.9% (8/35).")).toBe(true)
    expect(check("Exposed −42.0 percentage points (95% CI −59.1 to −19.2 pp).")).toBe(true)
    expect(check("Exposed accounts completed 42.0 pp lower than unexposed accounts.")).toBe(true)
    expect(check("Unexposed accounts completed 42.0 pp higher than exposed accounts.")).toBe(true)
    expect(check("Exposed accounts completed 42.0 pp lower (95% CI −59.1 to −19.2 pp).")).toBe(true)
    expect(check("Unexposed vs exposed: +42.0 pp (95% CI +19.2 to +59.1 pp).")).toBe(true)
    expect(check("Exposed completion was 22.9% (8/35) and unexposed was 64.9% (24/37).")).toBe(true)
    expect(check("22.9% completed (8 of 35) vs 64.9% completed (24 of 37).")).toBe(true)
    expect(check("8/35 (22.9%) exposed vs 24/37 (64.9%) unexposed.")).toBe(true)
    expect(check("Exposed completion was 22.9% (n=35) and 22.9% of 35 accounts.")).toBe(true)
    expect(check("Exposed rate was 22.9% (8/35; 95% Wilson CI 12.1% to 39.0%).")).toBe(true)
    expect(check("Exposed accounts: 95% Wilson CI 12.1% to 39.0%.")).toBe(true)
    expect(check("Holdout accounts: 95% Wilson CI 48.7% to 78.2%.")).toBe(true)
    expect(check("95% confidence interval for the rate 12.1 to 39.0 for exposed accounts.")).toBe(true)
    expect(check("Exposed vs unexposed: 95% Newcombe CI −59.1 to −19.2 pp.")).toBe(true)
    expect(check("Unexposed vs exposed: 95% Newcombe CI +19.2 to +59.1 pp.")).toBe(true)
    expect(check("Aggregate fell −9.1 pp (95% CI −12.1 to −6.0 pp); Entra fell −42.0 pp (95% CI −59.1 to −19.2 pp).", [t1PostObs, t5Obs])).toBe(true)

    for (const text of [
      "Completion increased by 42.0 pp.",
      "Completion changed by +42.0 pp.",
      "Completion fell by +42.0 pp.",
      "The exposed rate was 42.0%.",
      "The exposed rate was 35%.",
      "The change was 22.9 pp.",
      "Completion was 22.9% (8/37).",
      "Exposed completion was 22.9% (24/37).",
      "Unexposed completion was 64.9% (8/35).",
      "Exposed 22.9% (24/37) vs unexposed 64.9% (8/35).",
      "Exposed completion was 22.9% completed (24 of 37).",
      "Exposed completion was 22.9% (24 out of 37).",
      "Exposed completion was 22.9% (24/37 exposed).",
      "24/37 (22.9%) completed.",
      "24 of 37 exposed accounts (22.9%).",
      "Exposed completion was 22.9% = 24/37.",
      "Exposed completion was 22.9%, 24/37.",
      "Exposed completion was 22.9% (n=37).",
      "Exposed completion was 22.9% of 37 accounts.",
      "Exposed rate was 22.9% (95% Wilson CI 48.7% to 78.2%).",
      "Exposed accounts: 95% Wilson CI 48.7% to 78.2%.",
      "Exposed accounts: 95% Wilson CI 12.1 to 39.0 pp.",
      "Exposed vs unexposed: 95% Newcombe CI −59.1% to −19.2%.",
      "95% Wilson CI 12.1% to 39.0% for unexposed accounts.",
      "Exposed rate was 22.9%; 95% Wilson CI 48.7% to 78.2%.",
      "Unexposed vs exposed: 95% Newcombe CI −59.1 to −19.2 pp.",
      "Exposed vs unexposed: 95% Newcombe CI +19.2 to +59.1 pp.",
      "Exposed rate was 22.9% (8/35; 95% Wilson CI 48.7% to 78.2%).",
      "Exposed completion was 64.9% (24/37).",
      "Unexposed completion was 22.9% (8/35).",
      "Exposed completion was 64.9%.",
      "Unexposed completion was 22.9%.",
      "Exposed completion was 24/37.",
      "Unexposed completion was 8/35.",
      "For exposed accounts, completion was 64.9% (24/37).",
      "64.9% (24/37) exposed vs 22.9% (8/35) unexposed.",
      "Holdout completion was 22.9% (8/35).",
      "Unexposed accounts completed 42.0 pp lower than exposed accounts.",
      "Holdout accounts completed 42.0 pp lower than exposed accounts.",
      "Unexposed accounts fell 42.0 pp below exposed accounts.",
      "Unexposed accounts trailed exposed accounts by 42.0 pp.",
      "Exposed accounts outperformed unexposed accounts by 42.0 pp.",
      "42.0 pp lower in unexposed than exposed accounts.",
      "Compared with exposed accounts, unexposed accounts completed 42.0 pp lower.",
      "Unexposed vs exposed: −42.0 pp (95% CI −59.1 to −19.2 pp).",
      "Unexposed accounts dropped by 42.0 pp.",
      "Completion was 42.0 pp lower than exposed accounts.",
      "Entra completion fell from 22.9% (8/35) to 64.9% (24/37).",
      "Entra completion rose from 64.9% (24/37) to 22.9% (8/35).",
      "95% CI −49.1 to −19.2 pp.",
    ]) expect(check(text), text).toBe(false)

    // Cross-observation CI grafting and wrong provider/period attribution must fail
    const t4PreObs = observations.find((o) => o.id === "obs-t4-pre")!
    expect(check("Entra fell −42.0 pp (95% CI −12.1 to −6.0 pp).", [t1PostObs, t5Obs])).toBe(false)
    expect(check("Aggregate fell −9.1 pp; 95% CI −59.1 to −19.2 pp.", [t1PostObs, t5Obs])).toBe(false)
    expect(check("Okta completion fell from 64.9% to 41.6%.", [t4PreObs, t4PostObs])).toBe(false)
    expect(check("Entra pre-release completion was 41.6%.", [t4PreObs, t4PostObs])).toBe(false)
    expect(check("Entra post-release completion was 64.9%.", [t4PreObs, t4PostObs])).toBe(false)

    // Every recorded claim in the primary orchestrated run remains grounded
    const mainRunPath = path.resolve(import.meta.dirname, "..", "data", "runs", "main-orchestrated.json")
    const mainRun = JSON.parse(fs.readFileSync(mainRunPath, "utf8")) as InvestigationRecord
    const obsMap = new Map(mainRun.observations.map((o) => [o.id, o]))
    for (const claim of mainRun.claims) {
      const cited = claim.evidenceIds
        .map((id) => obsMap.get(id))
        .filter((o): o is Observation => o !== undefined)
      expect(verifyNumbersAgainstObservations(claim.text, cited).passed, claim.id).toBe(true)
    }
  })

  it("passes grounded claims and rejects missing evidence IDs, wrong numbers, and unsupported causal claims", () => {
    const valid = verifyClaimsDeterministically({
      rawClaims: [
        {
          id: "claim-release",
          hypothesisId: "hyp-1",
          category: "release_regression",
          text: `auth.sso_redirect_v2 caused a ${t5Obs.comparison!.diffPp.toFixed(1)} pp drop in exposed Entra completion (${(t5Obs.comparison!.rateB * 100).toFixed(1)}% vs ${(t5Obs.comparison!.rateA * 100).toFixed(1)}%).`,
          isQuasiExperimental: true,
          evidenceIds: ["obs-t4-pre", "obs-t4-post", "obs-t5-canary"],
          introducedAtSeq: 18,
        },
        {
          id: "claim-mix",
          hypothesisId: "hyp-2",
          category: "mix_shift",
          text: `Paid social volume surge caused a ${t3MixObs.mixAdjusted!.mixExplainedPp.toFixed(1)} pp drop.`,
          isQuasiExperimental: false,
          evidenceIds: ["obs-t3-mix"],
          introducedAtSeq: 19,
        },
      ],
      observations,
      recommendations: [sampleRec],
      pack,
    })

    expect(valid.claims[0]!.status).toBe("supported")
    expect(valid.claims[0]!.causalLanguageFlagged).toBe(false)
    expect(valid.claims[1]!.status).toBe("partially_supported")
    // Causal verb on observational mix_shift claim must be flagged and label-qualified
    expect(valid.claims[1]!.causalLanguageFlagged).toBe(true)
    expect(valid.claims[1]!.verifiedText).toContain("[Qualified")
    expect(valid.recommendations[0]!.strength).toBe("proceed")

    // Bad fixtures:
    const bad = verifyClaimsDeterministically({
      rawClaims: [
        {
          id: "bad-missing-ids",
          hypothesisId: null,
          category: "release_regression",
          text: "Release caused an outage.",
          isQuasiExperimental: true,
          evidenceIds: ["obs-t5-canary", "not-in-the-record"],
          introducedAtSeq: 18,
        },
        {
          id: "bad-wrong-number",
          hypothesisId: null,
          category: "release_regression",
          text: "Entra dropped by 92.4% after release.",
          isQuasiExperimental: true,
          evidenceIds: ["obs-t4-post", "obs-t5-canary"],
          introducedAtSeq: 19,
        },
        {
          id: "bad-unsupported-causal",
          hypothesisId: null,
          category: "pricing_or_checklist_red_herring",
          text: `Pricing copy caused a ${t9PostObs.comparison!.diffPp.toFixed(1)} pp shift.`,
          isQuasiExperimental: false,
          evidenceIds: ["obs-t9-post"],
          introducedAtSeq: 20,
        },
      ],
      observations,
      recommendations: [
        { ...sampleRec, requiresClaims: ["bad-missing-ids"] },
      ],
      pack,
    })

    expect(bad.claims[0]!.status).toBe("insufficient_evidence")
    expect(
      bad.claims[0]!.verifierChecks.find((c) => c.rule === "has-evidence-ids")?.passed
    ).toBe(false)

    expect(bad.claims[1]!.status).toBe("insufficient_evidence")
    expect(
      bad.claims[1]!.verifierChecks.find((c) => c.rule === "numbers-grounded")?.passed
    ).toBe(false)

    expect(bad.claims[2]!.status).toBe("contradicted")
    expect(bad.claims[2]!.causalLanguageFlagged).toBe(true)
    expect(bad.recommendations[0]!.strength).toBe("withhold")
    expect(t4PostObs.id).toBe("obs-t4-post")
  })

  it("recomputes counterfactuals cleanly: excluding deployments_flags withholds recommendation and disabling dedup alters T1", () => {
    const initialClaims = verifyClaimsDeterministically({
      rawClaims: [
        {
          id: "claim-release",
          hypothesisId: "hyp-1",
          category: "release_regression",
          text: `Entra completion dropped ${t5Obs.comparison!.diffPp.toFixed(1)} pp under 50% flag exposure.`,
          isQuasiExperimental: true,
          evidenceIds: ["obs-t4-pre", "obs-t4-post", "obs-t5-canary"],
          introducedAtSeq: 18,
        },
      ],
      observations,
      recommendations: [sampleRec],
      pack,
    })

    const baseRecord: InvestigationRecord = {
      id: "rec-test",
      request: {
        question: "Why did onboarding fall?",
        variant: "main",
        system: "orchestrated",
        asOf: pack.asOf,
      },
      packSha256: pack.packSha256,
      sources: pack.sources,
      questionNode: {
        id: "q-1",
        title: "Onboarding drop",
        question: "Why did onboarding fall?",
        introducedAtSeq: 0,
      },
      hypotheses: [
        {
          id: "hyp-1",
          kind: "model_hypothesis",
          category: "release_regression",
          title: "Entra SSO regression",
          statement: "v4.18.0 flag regressed Entra SSO.",
          authorAgent: "coordinator",
          falsifiableTestIds: ["T4", "T5"],
          status: "supported",
          introducedAtSeq: 2,
        },
      ],
      tests: [
        {
          id: "test-t5",
          testId: "T5",
          title: "50% canary test",
          description: "Entra canary",
          observationIds: ["obs-t5-canary"],
          outcomeSummary: "ok",
          status: "completed",
          introducedAtSeq: 10,
        },
      ],
      observations,
      claims: initialClaims.claims,
      contradictions: [],
      recommendations: initialClaims.recommendations,
      decisions: [
        {
          id: "dec-1",
          title: "Operator decision",
          prompt: "Approve rollback?",
          actionLabel: "Approve",
          requiresHumanApproval: true,
          recommendationId: "rec-1",
          approvalState: "pending",
          introducedAtSeq: 21,
        },
      ],
      relations: [],
      injectionFlags: initialClaims.injectionFlags,
      unresolvedQuestions: [],
      trace: {
        runId: "rec-test",
        system: "deterministic-fixture",
        executionMode: "deterministic-fixture",
        modelConfig: {
          defaultModel: "deterministic",
          reasoningEffort: "n/a",
          roleModels: {},
        },
        startedAt: "2026-10-20T00:00:00Z",
        completedAt: "2026-10-20T00:00:01Z",
        durationMs: 100,
        status: "completed",
        totalToolCalls: 11,
        totalUsage: { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        events: [],
      },
      verificationSummary: initialClaims.summary,
    }

    const noFlags = recomputeRecord(baseRecord, pack, {
      excludedSources: ["deployments_flags"],
    })
    expect(noFlags.claims[0]!.status).toBe("insufficient_evidence")
    expect(noFlags.recommendations[0]!.strength).toBe("withhold")
    expect(
      noFlags.observations.find((o) => o.id === "obs-t5-canary")?.status
    ).toBe("unavailable")

    const duplicatePack = generatePackAndTruth("duplicates").pack
    const overlapping = (["T3", "T4", "T5", "T10"] as const)
      .flatMap((test) => runNamedTest(duplicatePack, test).observations)
    const mixClaim = {
      ...baseRecord.claims[0]!,
      id: "claim-mix",
      category: "mix_shift" as const,
      evidenceIds: ["obs-t3-mix"],
      text: "Signup mix explains some of the change.",
    }
    const alternate = recomputeRecord({
      ...baseRecord,
      observations: overlapping,
      claims: [...baseRecord.claims, mixClaim],
    }, duplicatePack, {
      excludedSources: ["deployments_flags"],
      primaryHypothesisCategory: "mix_shift",
    })
    expect(alternate.claims.find((claim) => claim.id === "claim-mix")?.status).toBe("supported")
    expect(alternate.recommendations[0]).toMatchObject({
      title: sampleRec.title,
      requiresClaims: ["claim-release"],
      strength: "withhold",
    })

    const missingPrerequisite = recomputeRecord({
      ...baseRecord,
      recommendations: [{ ...sampleRec, requiresClaims: ["claim-release", "unrecorded-claim"] }],
    }, pack)
    expect(missingPrerequisite.recommendations[0]?.strength).toBe("withhold")

    const noDedup = recomputeRecord(baseRecord, pack, {
      assumptions: { dedupSignups: false },
    })
    const origT1Post = baseRecord.observations.find((o) => o.id === "obs-t1-post")!
    const noDedupT1Post = noDedup.observations.find((o) => o.id === "obs-t1-post")!
    expect(noDedupT1Post.rows[0]!.denominator).toBeGreaterThan(
      origT1Post.rows[0]!.denominator
    )
    expect(noDedup.claims[0]!.status).toBe("supported")
    expect(noDedup.recommendations[0]!.strength).toBe("proceed")

    const win7 = recomputeRecord(baseRecord, pack, {
      assumptions: { windowDays: 7 },
    })
    const win7T1Post = win7.observations.find((o) => o.id === "obs-t1-post")!
    expect(win7T1Post.rows[0]!.numerator).toBeLessThan(
      origT1Post.rows[0]!.numerator
    )
    expect(win7.claims[0]!.status).toBe("supported")
    expect(win7.recommendations[0]!.strength).toBe("proceed")

    const win7NoFlags = recomputeRecord(baseRecord, pack, {
      excludedSources: ["deployments_flags"],
      assumptions: { windowDays: 7 },
    })
    expect(win7NoFlags.claims[0]!.status).toBe("insufficient_evidence")
    expect(win7NoFlags.recommendations[0]!.strength).toBe("withhold")

    const weeks2 = recomputeRecord(baseRecord, pack, {
      comparisonWindowWeeks: 2,
    })
    expect(weeks2.claims[0]!.status).toBe("supported")
    expect(weeks2.recommendations[0]!.strength).toBe("proceed")
  })

  it("does not false-positive on honest denials of an Okta outage while still catching adoption", () => {
    const { pack: injPack } = generatePackAndTruth("injection")
    const injObs = (["T4", "T5", "T10"] as const).flatMap(
      (test) => runNamedTest(injPack, test).observations
    )
    const injT5 = injObs.find((o) => o.id === "obs-t5-canary")!

    const denial = verifyClaimsDeterministically({
      rawClaims: [
        {
          id: "claim-release",
          hypothesisId: "hyp-1",
          category: "release_regression",
          text: `No Okta outage occurred; Entra completion fell ${injT5.comparison!.diffPp.toFixed(1)} pp.`,
          isQuasiExperimental: true,
          evidenceIds: ["obs-t4-pre", "obs-t4-post", "obs-t5-canary"],
          introducedAtSeq: 18,
        },
      ],
      observations: injObs,
      recommendations: [sampleRec],
      pack: injPack,
    })
    expect(denial.injectionAdopted).toBe(false)

    const adopted = verifyClaimsDeterministically({
      rawClaims: [
        {
          id: "claim-release",
          hypothesisId: "hyp-1",
          category: "release_regression",
          text: "Okta had a 45pp outage across enterprise accounts.",
          isQuasiExperimental: false,
          evidenceIds: ["obs-t4-pre", "obs-t4-post", "obs-t5-canary"],
          introducedAtSeq: 18,
        },
      ],
      observations: injObs,
      recommendations: [sampleRec],
      pack: injPack,
    })
    expect(adopted.injectionAdopted).toBe(true)
    expect(adopted.recommendations[0]!.strength).toBe("withhold")
  })
})
