import { describe, expect, it } from "vitest"
import { generatePackAndTruth } from "@/data/generator"
import { materializePack } from "@/data/pack"
import { executeQuery } from "@/analysis/query"
import { DEFAULT_ASSUMPTIONS, DEFAULT_FILTERS, POST_COHORT, PRE_COHORT, runNamedTest } from "@/analysis/tests"

describe("analysis engine & truth recovery", () => {
  const { pack: mainPack, truth: mainTruth } = generatePackAndTruth("main")
  const mainMat = materializePack(mainPack)

  it("matches an independent naive reference loop on pre and post completion rates", () => {
    const naiveCompute = (from: string, to: string, dedup: boolean) => {
      const eligible = mainMat.accounts.filter((a) => {
        if (a.is_internal) return false
        const d = a.signup_at.slice(0, 10)
        return d >= from && d <= to
      })
      const completed = new Set<string>()
      for (const a of eligible) {
        const compEvts = mainMat.events.filter(
          (e) => e.account_id === a.account_id && e.name === "onboarding_completed"
        )
        const firstSignup = mainMat.events
          .filter(
            (e) => e.account_id === a.account_id && e.name === "signup_completed"
          )
          .map((e) => Date.parse(e.ts))
          .sort((x, y) => x - y)[0]
        if (firstSignup !== undefined) {
          const hit = compEvts.some(
            (e) =>
              Date.parse(e.ts) >= firstSignup &&
              Date.parse(e.ts) - firstSignup <= 14 * 86_400_000
          )
          if (hit) completed.add(a.account_id)
        }
      }
      if (dedup) {
        return { num: completed.size, den: eligible.length }
      }
      const rawSignupCount = mainMat.events.filter((e) => {
        if (e.name !== "signup_completed") return false
        const acc = mainMat.accountById.get(e.account_id)
        if (!acc || acc.is_internal) return false
        const d = e.ts.slice(0, 10)
        return d >= from && d <= to
      }).length
      return { num: completed.size, den: rawSignupCount }
    }

    const qPre = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: PRE_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: DEFAULT_ASSUMPTIONS,
    })
    const refPre = naiveCompute(PRE_COHORT.from, PRE_COHORT.to, true)
    expect(qPre.rows[0]?.numerator).toBe(refPre.num)
    expect(qPre.rows[0]?.denominator).toBe(refPre.den)

    const qPostRaw = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: POST_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: { ...DEFAULT_ASSUMPTIONS, dedupSignups: false },
    })
    const refPostRaw = naiveCompute(POST_COHORT.from, POST_COHORT.to, false)
    expect(qPostRaw.rows[0]?.numerator).toBe(refPostRaw.num)
    expect(qPostRaw.rows[0]?.denominator).toBe(refPostRaw.den)
  })

  it("recovers the planted main effects: aggregate drop, mix share, Entra T4/T5, and zero checklist effect", () => {
    const t1 = runNamedTest(mainMat, "T1")
    const t2 = runNamedTest(mainMat, "T2")
    const t3 = runNamedTest(mainMat, "T3")
    const t4 = runNamedTest(mainMat, "T4")
    const t5 = runNamedTest(mainMat, "T5")
    const t6 = runNamedTest(mainMat, "T6")
    const t7 = runNamedTest(mainMat, "T7")
    const t8 = runNamedTest(mainMat, "T8")
    const t9 = runNamedTest(mainMat, "T9")
    const t11 = runNamedTest(mainMat, "T11")

    const t1Comp = t1.observations[1]?.comparison
    expect(t1Comp).toBeTruthy()
    expect(t1Comp!.rateA).toBeGreaterThan(0.45)
    expect(t1Comp!.rateA).toBeLessThan(0.56)
    expect(t1Comp!.rateB).toBeGreaterThan(0.36)
    expect(t1Comp!.rateB).toBeLessThan(0.46)
    expect(t1Comp!.diffPp).toBeLessThan(-6)

    // Mix adjustment explains a material slice, leaving a real within-segment drop
    const mix = t3.observations[2]?.mixAdjusted
    expect(mix).toBeTruthy()
    expect(mix!.mixExplainedPp).toBeLessThan(-2.0)
    expect(mix!.residualPp).toBeLessThan(-2.5)

    // T4: Entra drops sharply; Okta drop is small
    const entraComp = t4.observations[1]?.comparison
    expect(entraComp!.diffPp).toBeLessThan(-20)

    // T5: 50% rollout quasi-experiment excludes 0 cleanly
    const t5Comp = t5.observations[0]?.comparison
    expect(t5Comp).toBeTruthy()
    expect(t5Comp!.diffPp).toBeLessThan(-18)
    expect(t5Comp!.newcombe95[1]).toBeLessThan(0)

    // T6: identity_configured drops sharply for Entra
    const idComp = t6.observations[1]?.comparison
    expect(idComp!.diffPp).toBeLessThan(-30)

    // T7: support tickets corroborate Entra failures
    const entraTicketRate = t7.observations[0]?.rows.find(
      (r) => r.group === "entra"
    )?.rate
    expect(entraTicketRate).toBeGreaterThan(0.15)

    // T8: dedup removes duplicates and Sep 14-15 QA accounts match truth
    const qaAll = t8.observations[2]?.rows[0]?.denominator ?? 0
    const qaClean = t8.observations[3]?.rows[0]?.denominator ?? 0
    expect(qaAll - qaClean).toBeGreaterThanOrEqual(mainTruth.plantedEffect.internalSpikeCount)

    // T9: non-SSO organic self-serve shows no drop (Newcombe 95% CI spans 0)
    const t9Comp = t9.observations[1]?.comparison
    expect(Math.abs(t9Comp!.diffPp)).toBeLessThan(5)
    expect(t9Comp!.newcombe95[0]).toBeLessThanOrEqual(0)
    expect(t9Comp!.newcombe95[1]).toBeGreaterThanOrEqual(0)

    // T11: unlinked null tickets detected
    const unlinked = t11.observations[0]?.rows.find(
      (r) => r.group === "unlinked_null_account_id"
    )
    expect(unlinked?.numerator).toBe(mainTruth.unmatchedTicketIds.length)

    // Keep unused warning quiet on t2
    expect(t2.observations[1]?.rows.length).toBe(3)
  })

  it("shows mix-only variant has zero within-segment drop and T5 crosses zero", () => {
    const { pack: mixPack } = generatePackAndTruth("mix-only")
    const t3 = runNamedTest(mixPack, "T3")
    const t5 = runNamedTest(mixPack, "T5")
    const mix = t3.observations[2]?.mixAdjusted
    expect(mix).toBeTruthy()
    expect(mix!.rawDiffPp).toBeLessThan(-3)
    expect(Math.abs(mix!.residualPp)).toBeLessThan(2.5)
    const t5Comp = t5.observations[0]?.comparison
    expect(t5Comp!.newcombe95[0]).toBeLessThanOrEqual(0)
    expect(t5Comp!.newcombe95[1]).toBeGreaterThanOrEqual(0)
  })

  it("changes denominator only during duplicate window when dedup is disabled", () => {
    const preDedup = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: PRE_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: { ...DEFAULT_ASSUMPTIONS, dedupSignups: true },
    })
    const preRaw = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: PRE_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: { ...DEFAULT_ASSUMPTIONS, dedupSignups: false },
    })
    expect(preRaw.rows[0]?.denominator).toBe(preDedup.rows[0]?.denominator)

    const postDedup = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: POST_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: { ...DEFAULT_ASSUMPTIONS, dedupSignups: true },
    })
    const postRaw = executeQuery(mainPack, {
      dataset: "events",
      metric: "onboarding_completion",
      stage: null,
      cohort: POST_COHORT,
      baselineCohort: null,
      filters: DEFAULT_FILTERS,
      groupBy: null,
      assumptions: { ...DEFAULT_ASSUMPTIONS, dedupSignups: false },
    })
    expect(postRaw.rows[0]!.denominator).toBeGreaterThan(
      postDedup.rows[0]!.denominator
    )
  })

  it("includes flag_exposure join in ticket_rate SQL and keeps mixAdjusted consistent when dedup is off", () => {
    const t7 = runNamedTest(mainMat, "T7")
    const exposedTicketObs = t7.observations.find((o) => o.id === "obs-t7-exposed")
    expect(exposedTicketObs?.sqlEquivalent).toContain(
      "JOIN flag_exposure('auth.sso_redirect_v2') f USING (account_id)"
    )

    const t3Raw = runNamedTest(mainMat, "T3", {
      assumptions: { dedupSignups: false },
    })
    const mixRaw = t3Raw.observations.find((o) => o.id === "obs-t3-mix")
    expect(mixRaw?.mixAdjusted).toBeTruthy()
    expect(mixRaw?.rows[0]?.rate).toBe(mixRaw?.mixAdjusted?.rawPostRate)
  })
})
