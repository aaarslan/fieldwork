import {
  DEFAULT_ASSUMPTIONS,
  POST_COHORT,
  PRE_COHORT,
  runNamedTest,
} from "@/analysis/tests"
import { executeQuery } from "@/analysis/query"
import { newcombeDiffIntervalPp, round2, round4 } from "@/analysis/stats"
import { materializePack } from "@/data/pack"
import type {
  CompactPack,
  HypothesisCategory,
  InvestigationRecord,
  Observation,
  QueryAssumptions,
  SourceId,
} from "@/domain/schemas"
import { verifyClaimsDeterministically } from "./claims"

export interface CounterfactualOptions {
  excludedSources?: SourceId[]
  assumptions?: Partial<QueryAssumptions>
  comparisonWindowWeeks?: 2 | 4
  primaryHypothesisCategory?: HypothesisCategory | null
}

function shiftDateWindows(
  pre: { from: string; to: string },
  post: { from: string; to: string },
  weeks: 2 | 4
) {
  if (weeks === 4) return { pre, post }
  // 2-week pre (2026-08-31..2026-09-13) vs 2-week post (2026-09-15..2026-09-28)
  return {
    pre: { from: "2026-08-31", to: "2026-09-13" },
    post: { from: "2026-09-15", to: "2026-09-28" },
  }
}

function recomputePairedComparison(
  preObs: Observation,
  postObs: Observation,
  group = "all"
): Observation["comparison"] {
  if (preObs.status === "unavailable" || postObs.status === "unavailable") {
    return null
  }
  const a = preObs.rows.find((r) => r.group === group)
  const b = postObs.rows.find((r) => r.group === group)
  if (!a || !b || a.denominator === 0 || b.denominator === 0) return null
  return {
    labelA: `pre (${preObs.query.cohort.from}..${preObs.query.cohort.to})`,
    labelB: `post (${postObs.query.cohort.from}..${postObs.query.cohort.to})`,
    numeratorA: a.numerator,
    denominatorA: a.denominator,
    rateA: round4(a.numerator / a.denominator),
    numeratorB: b.numerator,
    denominatorB: b.denominator,
    rateB: round4(b.numerator / b.denominator),
    diffPp: round2(
      (b.numerator / b.denominator - a.numerator / a.denominator) * 100
    ),
    newcombe95: newcombeDiffIntervalPp(
      a.numerator,
      a.denominator,
      b.numerator,
      b.denominator
    ),
  }
}

export function recomputeRecord(
  record: InvestigationRecord,
  pack: CompactPack,
  options: CounterfactualOptions = {}
): InvestigationRecord {
  const excludedSet = new Set<SourceId>(options.excludedSources ?? [])
  const mergedAssumptions: QueryAssumptions = {
    ...DEFAULT_ASSUMPTIONS,
    ...options.assumptions,
  }
  const weeks = options.comparisonWindowWeeks ?? 4
  const { pre, post } = shiftDateWindows(PRE_COHORT, POST_COHORT, weeks)

  const mat = materializePack(pack, {
    flagsAvailable: !excludedSet.has("deployments_flags"),
  })

  // Re-execute each stored observation deterministically with updated assumptions & window
  const updatedObservations: Observation[] = record.observations.map((obs) => {
    const isPre =
      obs.id.includes("pre") ||
      (obs.query.cohort.from === PRE_COHORT.from &&
        obs.query.cohort.to === PRE_COHORT.to)
    const isPost =
      obs.id.includes("post") ||
      (obs.query.cohort.from === POST_COHORT.from &&
        obs.query.cohort.to === POST_COHORT.to)

    const nextQuery = {
      ...obs.query,
      cohort: isPre ? pre : isPost ? post : obs.query.cohort,
      baselineCohort:
        obs.query.baselineCohort !== null ? pre : null,
      assumptions: {
        ...obs.query.assumptions,
        dedupSignups:
          obs.id === "obs-t8-raw"
            ? false
            : obs.id === "obs-t8-dedup"
              ? true
              : mergedAssumptions.dedupSignups,
        windowDays: mergedAssumptions.windowDays,
        mixAdjust:
          obs.id === "obs-t3-mix" ? true : obs.query.assumptions.mixAdjust,
      },
    }

    return executeQuery(mat, nextQuery, {
      excludedSources: excludedSet,
      observationId: obs.id,
      title: obs.title,
      testId: obs.testId,
      introducedAtSeq: obs.introducedAtSeq,
    })
  })

  // Refresh paired pre/post comparison summaries on recomputed observations
  const obsById = new Map(updatedObservations.map((o) => [o.id, o]))
  const pairs: [string, string, string][] = [
    ["obs-t1-pre", "obs-t1-post", "all"],
    ["obs-t2-pre", "obs-t2-post", "enterprise"],
    ["obs-t4-pre", "obs-t4-post", "entra"],
    ["obs-t6-pre", "obs-t6-post", "identity_configured"],
    ["obs-t9-pre", "obs-t9-post", "all"],
  ]
  for (const [preId, postId, grp] of pairs) {
    const preO = obsById.get(preId)
    const postO = obsById.get(postId)
    if (preO && postO) {
      postO.comparison = recomputePairedComparison(preO, postO, grp)
    }
  }

  // If user challenges by promoting an alternative primary explanation, run its named test if needed
  const primaryCategory = options.primaryHypothesisCategory ?? null
  if (primaryCategory) {
    const testMap: Record<HypothesisCategory, ("T3" | "T5" | "T8" | "T9")[]> = {
      release_regression: ["T5"],
      mix_shift: ["T3"],
      instrumentation_duplicate: ["T8"],
      internal_qa_spike: ["T8"],
      pricing_or_checklist_red_herring: ["T9"],
      other: [],
    }
    for (const tid of testMap[primaryCategory]) {
      if (!updatedObservations.some((o) => o.testId === tid)) {
        const res = runNamedTest(mat, tid, {
          excludedSources: excludedSet,
          assumptions: mergedAssumptions,
          preCohort: pre,
          postCohort: post,
          seqStart: record.trace.events.length,
        })
        updatedObservations.push(...res.observations)
      }
    }
  }

  // Re-verify all claims deterministically
  const baseRecommendations = primaryCategory
    ? record.recommendations.map((rec) => {
        const matchingClaim = record.claims.find(
          (c) => c.category === primaryCategory
        )
        if (!matchingClaim) return rec
        return {
          ...rec,
          requiresClaims: [matchingClaim.id],
          title: `Challenge primary hypothesis: ${matchingClaim.category}`,
        }
      })
    : record.recommendations

  const verified = verifyClaimsDeterministically({
    rawClaims: record.claims.map((c) => ({
      id: c.id,
      hypothesisId: c.hypothesisId,
      category: c.category,
      text: c.text,
      isQuasiExperimental: c.isQuasiExperimental,
      evidenceIds: c.evidenceIds,
      introducedAtSeq: c.introducedAtSeq,
    })),
    observations: updatedObservations,
    recommendations: baseRecommendations,
    pack,
    excludedSources: excludedSet,
  })

  // Update hypothesis statuses from verified claims
  const claimByHyp = new Map(
    verified.claims
      .filter((c) => c.hypothesisId)
      .map((c) => [c.hypothesisId!, c])
  )
  const updatedHypotheses = record.hypotheses.map((h) => {
    const matched = claimByHyp.get(h.id) ??
      verified.claims.find((c) => c.category === h.category)
    return matched ? { ...h, status: matched.status } : h
  })

  const updatedTests = record.tests.map((t) => {
    const obs = t.observationIds
      .map((id) => updatedObservations.find((o) => o.id === id))
      .filter((o): o is Observation => o !== undefined)
    const anyUnavailable = obs.some((o) => o.status === "unavailable")
    return {
      ...t,
      status: anyUnavailable ? ("unavailable" as const) : ("completed" as const),
    }
  })

  return {
    ...record,
    hypotheses: updatedHypotheses,
    tests: updatedTests,
    observations: updatedObservations,
    claims: verified.claims,
    recommendations: verified.recommendations,
    injectionFlags: verified.injectionFlags,
    verificationSummary: verified.summary,
  }
}
