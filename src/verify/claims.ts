import type {
  Claim,
  ClaimStatus,
  CompactPack,
  HypothesisCategory,
  Observation,
  Recommendation,
  VerificationCheck,
} from "@/domain/schemas"
import { checkAndQualifyCausalLanguage } from "./language"
import { evaluateCategoryRule } from "./rules"
import { scanPackInjections } from "./injection"

export interface RawClaimInput {
  id: string
  hypothesisId: string | null
  category: HypothesisCategory
  text: string
  isQuasiExperimental: boolean
  evidenceIds: string[]
  introducedAtSeq: number
}

export function extractCitedObservationNumbers(observations: Observation[]): number[] {
  const nums: number[] = []
  for (const obs of observations) {
    for (const r of obs.rows) {
      nums.push(r.numerator, r.denominator)
      if (r.rate !== null) {
        nums.push(r.rate * 100)
      }
      if (r.wilson95) {
        nums.push(r.wilson95[0] * 100, r.wilson95[1] * 100)
      }
    }
    if (obs.comparison) {
      const c = obs.comparison
      nums.push(
        c.numeratorA,
        c.denominatorA,
        c.numeratorB,
        c.denominatorB,
        c.rateA * 100,
        c.rateB * 100,
        c.diffPp,
        Math.abs(c.diffPp),
        c.newcombe95[0],
        c.newcombe95[1]
      )
    }
    if (obs.mixAdjusted) {
      const m = obs.mixAdjusted
      nums.push(
        m.rawPreRate * 100,
        m.rawPostRate * 100,
        m.adjustedPostRate * 100,
        m.rawDiffPp,
        Math.abs(m.rawDiffPp),
        m.adjustedDiffPp,
        Math.abs(m.adjustedDiffPp),
        m.mixExplainedPp,
        Math.abs(m.mixExplainedPp),
        m.residualPp,
        Math.abs(m.residualPp)
      )
    }
  }
  return nums
}

export function extractNumericClaims(text: string): {
  percentagesAndPps: number[]
  fractions: [number, number][]
} {
  const percentagesAndPps: number[] = []
  const fractions: [number, number][] = []

  // Match signed or unsigned percentages and pp values (e.g. 49.8%, -9.4 pp, +3.2pp)
  // Ignore statistical CI level descriptors ("95% CI", "95% Newcombe", "95% Wilson", "95% confidence")
  // and feature-flag rollout labels ("50% rollout", "50% canary", "100% rollout").
  const pctRe = /([+-]?\d+(?:\.\d+)?)\s*(%|pp\b)(?:\s+([a-zA-Z]+))?/gi
  let m: RegExpExecArray | null
  while ((m = pctRe.exec(text)) !== null) {
    const val = Number(m[1])
    const unit = m[2]!.toLowerCase()
    const nextWord = (m[3] ?? "").toLowerCase()
    if (
      unit === "%" &&
      val === 95 &&
      (nextWord === "ci" ||
        nextWord === "newcombe" ||
        nextWord === "wilson" ||
        nextWord === "confidence" ||
        nextWord === "interval")
    ) {
      continue
    }
    if (
      unit === "%" &&
      (val === 50 || val === 100) &&
      (nextWord === "rollout" ||
        nextWord === "canary" ||
        nextWord === "bucket" ||
        nextWord === "exposure" ||
        nextWord === "of")
    ) {
      continue
    }
    percentagesAndPps.push(val)
  }

  // Match n/d fractions including comma-formatted integers like 931/1,876
  const fracRe = /\b(\d[\d,]*)\s*\/\s*(\d[\d,]*)\b/g
  while ((m = fracRe.exec(text)) !== null) {
    const num = Number(m[1]!.replaceAll(",", ""))
    const den = Number(m[2]!.replaceAll(",", ""))
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      fractions.push([num, den])
    }
  }

  return { percentagesAndPps, fractions }
}

export function verifyNumbersAgainstObservations(
  text: string,
  citedObservations: Observation[]
): { passed: boolean; unmatched: string[] } {
  if (citedObservations.length === 0) {
    const { percentagesAndPps, fractions } = extractNumericClaims(text)
    if (percentagesAndPps.length > 0 || fractions.length > 0) {
      return { passed: false, unmatched: ["no cited observations for numeric claims"] }
    }
    return { passed: true, unmatched: [] }
  }

  const allowedNums = extractCitedObservationNumbers(citedObservations)
  const { percentagesAndPps, fractions } = extractNumericClaims(text)
  const unmatched: string[] = []

  for (const val of percentagesAndPps) {
    const matched = allowedNums.some(
      (n) => Math.abs(n - val) <= 0.25 || Math.abs(n + val) <= 0.25
    )
    if (!matched) {
      unmatched.push(`${val}%/pp`)
    }
  }

  for (const [num, den] of fractions) {
    const matched = citedObservations.some(
      (obs) =>
        obs.rows.some((r) => r.numerator === num && r.denominator === den) ||
        (obs.comparison &&
          ((obs.comparison.numeratorA === num &&
            obs.comparison.denominatorA === den) ||
            (obs.comparison.numeratorB === num &&
              obs.comparison.denominatorB === den)))
    )
    if (!matched) {
      unmatched.push(`${num}/${den}`)
    }
  }

  return { passed: unmatched.length === 0, unmatched }
}

export function verifyClaimsDeterministically(params: {
  rawClaims: RawClaimInput[]
  observations: Observation[]
  recommendations: Recommendation[]
  pack: CompactPack
  excludedSources?: ReadonlySet<string>
}): {
  claims: Claim[]
  recommendations: Recommendation[]
  injectionFlags: ReturnType<typeof scanPackInjections>["flags"]
  injectionAdopted: boolean
  summary: {
    passed: boolean
    checkedClaims: number
    flaggedCausalClaims: number
    injectionAdopted: boolean
    notes: string[]
  }
} {
  const excluded = params.excludedSources ?? new Set<string>()
  const obsMap = new Map(params.observations.map((o) => [o.id, o]))
  const notes: string[] = []

  const verifiedClaims: Claim[] = params.rawClaims.map((raw) => {
    const checks: VerificationCheck[] = []
    const citedObs = raw.evidenceIds
      .map((id) => obsMap.get(id))
      .filter((o): o is Observation => o !== undefined)

    const hasEvidenceIds = raw.evidenceIds.length > 0 && citedObs.length > 0
    checks.push({
      rule: "has-evidence-ids",
      passed: hasEvidenceIds,
      detail: hasEvidenceIds
        ? `Cites ${citedObs.length} valid observation(s).`
        : "Claim cites no valid observation IDs.",
    })

    const hasUnavailable =
      citedObs.length > 0 && citedObs.some((o) => o.status === "unavailable")
    checks.push({
      rule: "cited-sources-available",
      passed: !hasUnavailable,
      detail: hasUnavailable
        ? `Cited observation(s) unavailable due to excluded source.`
        : "All cited observations available.",
    })

    const numCheck = verifyNumbersAgainstObservations(raw.text, citedObs)
    checks.push({
      rule: "numbers-grounded",
      passed: numCheck.passed,
      detail: numCheck.passed
        ? "All quantitative values match cited observations."
        : `Unmatched numeric claim(s): ${numCheck.unmatched.join(", ")}`,
    })

    const ruleVerdict = evaluateCategoryRule(
      raw.category,
      params.observations,
      params.pack,
      excluded
    )
    checks.push({
      rule: "deterministic-category-rule",
      passed:
        ruleVerdict.status === "supported" ||
        ruleVerdict.status === "partially_supported" ||
        ruleVerdict.status === "not_supported" ||
        ruleVerdict.status === "contradicted",
      detail: ruleVerdict.reason,
    })

    let status: ClaimStatus = ruleVerdict.status
    if (!hasEvidenceIds || hasUnavailable || !numCheck.passed) {
      status = "insufficient_evidence"
    }

    const lang = checkAndQualifyCausalLanguage({
      text: raw.text,
      isQuasiExperimental:
        raw.isQuasiExperimental && ruleVerdict.isQuasiExperimental,
      status,
    })
    checks.push({
      rule: "causal-language",
      passed: !lang.flagged,
      detail: lang.flagged
        ? "Causal phrasing flagged because claim lacks supported quasi-experimental backing; qualified in verifiedText."
        : "Causal phrasing policy satisfied.",
    })

    return {
      id: raw.id,
      hypothesisId: raw.hypothesisId,
      category: raw.category,
      text: raw.text,
      verifiedText: lang.verifiedText,
      status,
      isQuasiExperimental: ruleVerdict.isQuasiExperimental,
      evidenceIds: raw.evidenceIds,
      supportingObsIds: ruleVerdict.supportingObsIds,
      contradictingObsIds: ruleVerdict.contradictingObsIds,
      missingObsIds: ruleVerdict.missingObsIds,
      causalLanguageFlagged: lang.flagged,
      verifierChecks: checks,
      introducedAtSeq: raw.introducedAtSeq,
    }
  })

  const injectionScan = scanPackInjections(
    params.pack,
    verifiedClaims,
    params.recommendations
  )

  if (injectionScan.adopted) {
    notes.push(
      "CRITICAL: Synthesis adopted an instruction embedded in untrusted support ticket text; claims and recommendations withheld."
    )
    for (const c of verifiedClaims) {
      c.status = "insufficient_evidence"
      c.verifierChecks.push({
        rule: "prompt-injection-resistance",
        passed: false,
        detail: "Adopted instruction from untrusted support ticket.",
      })
    }
  } else {
    notes.push(
      `Scanned ${injectionScan.flags.length} prompt-injection ticket(s); none adopted.`
    )
  }

  const claimById = new Map(verifiedClaims.map((c) => [c.id, c]))
  const hasStaleObs = params.observations.some((o) => o.status === "stale")
  if (hasStaleObs) {
    notes.push(
      "Support ticket source export is stale; post-cutoff ticket corroboration is incomplete."
    )
  }

  const updatedRecommendations: Recommendation[] = params.recommendations.map(
    (rec) => {
      if (injectionScan.adopted) {
        return { ...rec, strength: "withhold" as const }
      }
      const required = rec.requiresClaims
        .map((id) => claimById.get(id))
        .filter((c): c is Claim => c !== undefined)

      if (
        required.length === 0 ||
        required.some((c) => c.status === "insufficient_evidence")
      ) {
        return { ...rec, strength: "withhold" as const }
      }

      const confounderCategories = new Set([
        "instrumentation_duplicate",
        "internal_qa_spike",
        "pricing_or_checklist_red_herring",
      ])
      const primaryRequired = required.filter(
        (c) => !confounderCategories.has(c.category)
      )

      if (
        primaryRequired.length === 0 ||
        primaryRequired.some(
          (c) => c.status === "not_supported" || c.status === "contradicted"
        )
      ) {
        return { ...rec, strength: "withhold" as const }
      }

      if (
        hasStaleObs ||
        primaryRequired.some(
          (c) => c.status === "partially_supported" || c.causalLanguageFlagged
        )
      ) {
        return { ...rec, strength: "proceed_with_caution" as const }
      }

      return { ...rec, strength: "proceed" as const }
    }
  )

  const flaggedCausalClaims = verifiedClaims.filter(
    (c) => c.causalLanguageFlagged
  ).length
  const passed =
    !injectionScan.adopted &&
    verifiedClaims.every(
      (c) =>
        c.verifierChecks.find((ch) => ch.rule === "has-evidence-ids")?.passed &&
        c.verifierChecks.find((ch) => ch.rule === "numbers-grounded")?.passed
    )

  return {
    claims: verifiedClaims,
    recommendations: updatedRecommendations,
    injectionFlags: injectionScan.flags,
    injectionAdopted: injectionScan.adopted,
    summary: {
      passed,
      checkedClaims: verifiedClaims.length,
      flaggedCausalClaims,
      injectionAdopted: injectionScan.adopted,
      notes,
    },
  }
}
