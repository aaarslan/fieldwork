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

const MATCH_TOLERANCE = 0.25
const DOWN = /^(?:declin\w*|decreas\w*|drop\w*|fell|fall\w*|lower(?:ed)?|down|reduc\w*)\b/i
const UP = /^(?:increas\w*|ris\w*|rose|higher|up|gain\w*|rais\w*)\b/i

function citedMeasurements(observations: Observation[]) {
  const rates: number[] = []
  const changes: number[] = []
  const rateIntervals: [number, number][] = []
  const changeIntervals: [number, number][] = []
  const fractions = new Set<string>()
  let hasCanary = false

  for (const observation of observations) {
    if (observation.status !== "ok" && observation.status !== "stale") continue
    for (const row of observation.rows) {
      fractions.add(`${row.numerator}/${row.denominator}`)
      if (row.rate !== null) rates.push(row.rate * 100)
      if (row.wilson95) rateIntervals.push([row.wilson95[0] * 100, row.wilson95[1] * 100])
    }
    if (observation.comparison) {
      const { comparison } = observation
      fractions.add(`${comparison.numeratorA}/${comparison.denominatorA}`)
      fractions.add(`${comparison.numeratorB}/${comparison.denominatorB}`)
      rates.push(comparison.rateA * 100, comparison.rateB * 100)
      changes.push(comparison.diffPp)
      changeIntervals.push(comparison.newcombe95)
      if (observation.testId === "T5") hasCanary = true
    }
    if (observation.mixAdjusted) {
      const mix = observation.mixAdjusted
      rates.push(mix.rawPreRate * 100, mix.rawPostRate * 100, mix.adjustedPostRate * 100)
      changes.push(mix.rawDiffPp, mix.adjustedDiffPp, mix.mixExplainedPp, mix.residualPp)
    }
  }

  return { rates, changes, rateIntervals, changeIntervals, fractions, hasCanary }
}

function direction(prefix: string, suffix: string) {
  const trailingVerb = prefix.match(/([a-z]+)\s+(?:by\s+|of\s+)?(?:about\s+|approximately\s+|roughly\s+)?$/i)?.[1] ?? ""
  if (DOWN.test(trailingVerb) || DOWN.test(suffix.trimStart())) return -1
  if (UP.test(trailingVerb) || UP.test(suffix.trimStart())) return 1
  return 0
}

function sameNumber(a: number, b: number) {
  return Math.abs(a - b) <= MATCH_TOLERANCE
}

export function verifyNumbersAgainstObservations(
  text: string,
  citedObservations: Observation[]
): { passed: boolean; unmatched: string[]; checked: number } {
  const cited = citedMeasurements(citedObservations)
  const unmatched: string[] = []
  let checked = 0
  let normalized = text.replaceAll("−", "-").replaceAll(/[–—]/g, "-")
  const unitPattern = String.raw`%|pp\b|percentage[ -]points?\b`
  const valuePattern = String.raw`[+-]?\d+(?:\.\d+)?`
  const intervalPattern = new RegExp(
    String.raw`(?:95\s*%\s*(?:(?:newcombe|wilson)\s+)?(?:CI|confidence interval|interval)\s*:?\s*)[\[(]?(?<lower>${valuePattern})\s*%?\s*(?:,|to|-)\s*(?<upper>${valuePattern})\s*[\])]?(?:\s*(?<unit>${unitPattern}))?`,
    "gi"
  )

  normalized = normalized.replace(intervalPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as { lower: string; upper: string; unit?: string }
    checked += 1
    const lower = Number(groups.lower)
    const upper = Number(groups.upper)
    const intervals = groups.unit === "%" || /wilson/i.test(match)
      ? cited.rateIntervals
      : cited.changeIntervals
    if (!intervals.some(([a, b]) => sameNumber(a, lower) && sameNumber(b, upper))) unmatched.push(match)
    return " ".repeat(match.length)
  })

  const scalarPattern = new RegExp(String.raw`(?<![\w.,])(${valuePattern})\s*(${unitPattern})`, "gi")
  for (const match of normalized.matchAll(scalarPattern)) {
    const raw = match[1]!
    const value = Number(raw)
    const unit = match[2]!.toLowerCase()
    const before = normalized.slice(Math.max(0, match.index - 45), match.index)
    const after = normalized.slice(match.index + match[0].length)
    if (unit === "%") {
      if (value === 95 && /^\s*(?:CI\b|Newcombe\b|Wilson\b|confidence\b|interval\b)/i.test(after)) continue
      checked += 1
      if (value === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(after)) continue
      if (!cited.rates.some((rate) => sameNumber(rate, value))) unmatched.push(match[0])
      continue
    }

    checked += 1
    const sign = direction(before, after)
    const explicitSign = /^[+-]/.test(raw)
    const candidate = explicitSign || !sign ? value : value * sign
    const compatible = !explicitSign || !sign || Math.sign(value) === sign || value === 0
    if (!compatible || !cited.changes.some((change) =>
      sameNumber(explicitSign || sign ? change : Math.abs(change), candidate)
    )) unmatched.push(match[0])
  }

  for (const match of normalized.matchAll(/\b(\d[\d,]*)\s*\/\s*(\d[\d,]*)\b/g)) {
    checked += 1
    const ratio = `${Number(match[1]!.replaceAll(",", ""))}/${Number(match[2]!.replaceAll(",", ""))}`
    if (!cited.fractions.has(ratio)) unmatched.push(match[0])
  }

  return { passed: unmatched.length === 0, unmatched, checked }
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

    const hasEvidenceIds = raw.evidenceIds.length > 0 && citedObs.length === raw.evidenceIds.length
    checks.push({
      rule: "has-evidence-ids",
      passed: hasEvidenceIds,
      detail: hasEvidenceIds
        ? `Cites ${citedObs.length} valid observation(s).`
        : "Claim has no citations or cites one or more missing observations.",
    })

    const hasUnavailable =
      citedObs.length > 0 && citedObs.some((o) => o.status === "unavailable" || o.status === "error")
    checks.push({
      rule: "cited-sources-available",
      passed: !hasUnavailable,
      detail: hasUnavailable
        ? `At least one cited observation is excluded or failed.`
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
        required.length !== rec.requiresClaims.length ||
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
