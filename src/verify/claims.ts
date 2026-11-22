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
const PAIR_BREAK =
  /\b(?:vs\.?|versus|to|from|and|or|but|while|whereas|compared|against|than|was|were|is|are|fell|rose|dropped|increased|reached)\b/i

interface RateEntry {
  ratePct: number
  numerator: number
  denominator: number
  ratio: string
  wilson95: [number, number] | null
}

interface ChangeEntry {
  diffPp: number
  newcombe95: [number, number]
}

function citedMeasurements(observations: Observation[]) {
  const rates: number[] = []
  const changes: number[] = []
  const rateIntervals: [number, number][] = []
  const changeIntervals: [number, number][] = []
  const fractions = new Set<string>()
  const rateEntries: RateEntry[] = []
  const changeEntries: ChangeEntry[] = []
  let hasCanary = false

  for (const observation of observations) {
    if (observation.status !== "ok" && observation.status !== "stale") continue
    for (const row of observation.rows) {
      const ratio = `${row.numerator}/${row.denominator}`
      fractions.add(ratio)
      const wilson95: [number, number] | null = row.wilson95
        ? [row.wilson95[0] * 100, row.wilson95[1] * 100]
        : null
      if (wilson95) rateIntervals.push(wilson95)
      if (row.rate !== null) {
        const ratePct = row.rate * 100
        rates.push(ratePct)
        rateEntries.push({
          ratePct,
          numerator: row.numerator,
          denominator: row.denominator,
          ratio,
          wilson95,
        })
      }
    }
    if (observation.comparison) {
      const { comparison } = observation
      const ratioA = `${comparison.numeratorA}/${comparison.denominatorA}`
      const ratioB = `${comparison.numeratorB}/${comparison.denominatorB}`
      fractions.add(ratioA)
      fractions.add(ratioB)
      rates.push(comparison.rateA * 100, comparison.rateB * 100)
      rateEntries.push(
        {
          ratePct: comparison.rateA * 100,
          numerator: comparison.numeratorA,
          denominator: comparison.denominatorA,
          ratio: ratioA,
          wilson95: null,
        },
        {
          ratePct: comparison.rateB * 100,
          numerator: comparison.numeratorB,
          denominator: comparison.denominatorB,
          ratio: ratioB,
          wilson95: null,
        }
      )
      changes.push(comparison.diffPp)
      changeIntervals.push(comparison.newcombe95)
      changeEntries.push({
        diffPp: comparison.diffPp,
        newcombe95: comparison.newcombe95,
      })
      if (observation.testId === "T5") hasCanary = true
    }
    if (observation.mixAdjusted) {
      const mix = observation.mixAdjusted
      rates.push(mix.rawPreRate * 100, mix.rawPostRate * 100, mix.adjustedPostRate * 100)
      changes.push(mix.rawDiffPp, mix.adjustedDiffPp, mix.mixExplainedPp, mix.residualPp)
    }
  }

  return {
    rates,
    changes,
    rateIntervals,
    changeIntervals,
    fractions,
    rateEntries,
    changeEntries,
    hasCanary,
  }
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

function parseCount(raw: string) {
  return Number(raw.replaceAll(",", ""))
}

function sameChange(raw: string, before: string, after: string, expected: number) {
  const value = Number(raw)
  const sign = direction(before, after)
  const explicitSign = /^[+-]/.test(raw)
  const candidate = explicitSign || !sign ? value : value * sign
  const compatible = !explicitSign || !sign || Math.sign(value) === sign || value === 0
  return compatible && sameNumber(explicitSign || sign ? expected : Math.abs(expected), candidate)
}

function closeUnmatched(match: string) {
  const trimmed = match.trim()
  const parens = (trimmed.match(/\(/g) ?? []).length - (trimmed.match(/\)/g) ?? []).length
  if (parens > 0) return `${trimmed}${")".repeat(parens)}`
  const brackets = (trimmed.match(/\[/g) ?? []).length - (trimmed.match(/\]/g) ?? []).length
  if (brackets > 0) return `${trimmed}${"]".repeat(brackets)}`
  return trimmed
}

function isRateIntervalMatch(
  match: string,
  groups: { lowerPct?: string; upperPct?: string; unit?: string }
) {
  return (
    groups.unit === "%" ||
    Boolean(groups.lowerPct) ||
    Boolean(groups.upperPct) ||
    /wilson/i.test(match)
  )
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
  const countPattern = String.raw`\d[\d,]*`
  const ratioSep = String.raw`(?:\/|\b(?:out\s+)?of\b)`
  const descPattern = String.raw`(?:\s+[a-z][a-z0-9'-]*){0,4}`
  const parenTailPattern = String.raw`(?:\s+[a-z][a-z0-9'-]*){0,3}`
  const intervalCore = String.raw`95\s*%\s*(?:(?:newcombe|wilson)\s+)?(?:CI|confidence interval|interval)(?:\s+for\s+(?:the\s+)?(?:difference|gap|change|rate))?\s*:?\s*[\[(]?(?<lower>${valuePattern})\s*(?<lowerPct>%)?\s*(?:,|to|-)\s*(?<upper>${valuePattern})\s*(?<upperPct>%)?\s*[\])]?(?:\s*(?<unit>${unitPattern}))?`
  const changeAfterPattern = String.raw`(?:\s+(?:lower|higher|down|up|difference|gap|drop|decline|shift|change|reduction|increase|gain|effect|residual)){0,2}`

  const replaceChangeWithInterval = (pattern: RegExp) => {
    normalized = normalized.replace(pattern, (match: string, ...args: unknown[]) => {
      const offset = args.at(-3) as number
      const full = args.at(-2) as string
      const groups = args.at(-1) as {
        val: string
        after?: string
        lower: string
        upper: string
        lowerPct?: string
        upperPct?: string
        unit?: string
      }
      checked += 1
      const before = full.slice(Math.max(0, offset - 45), offset)
      const lower = Number(groups.lower)
      const upper = Number(groups.upper)
      const matched =
        !isRateIntervalMatch(match, groups) &&
        cited.changeEntries.some(
          (entry) =>
            sameChange(groups.val, before, groups.after ?? "", entry.diffPp) &&
            sameNumber(entry.newcombe95[0], lower) &&
            sameNumber(entry.newcombe95[1], upper)
        )
      if (!matched) unmatched.push(closeUnmatched(match))
      return " ".repeat(match.length)
    })
  }

  replaceChangeWithInterval(
    new RegExp(
      String.raw`(?<![\w.,])(?<val>${valuePattern})\s*(?:pp\b|percentage[ -]points?\b)(?<after>${changeAfterPattern})\s*[\[(]\s*${intervalCore}\s*[\])]`,
      "gi"
    )
  )
  replaceChangeWithInterval(
    new RegExp(
      String.raw`(?<![\w.,])(?<val>${valuePattern})\s*(?:pp\b|percentage[ -]points?\b)(?<after>${changeAfterPattern})\s*[;,]\s*${intervalCore}`,
      "gi"
    )
  )

  const rateWithIntervalPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*(?:(?:[nN]\s*=\s*)?(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})${parenTailPattern}\s*[;,]\s*)?${intervalCore}\s*[\])]`,
    "gi"
  )
  normalized = normalized.replace(rateWithIntervalPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as {
      rate: string
      desc?: string
      num?: string
      den?: string
      lower: string
      upper: string
      lowerPct?: string
      upperPct?: string
      unit?: string
    }
    const desc = groups.desc ?? ""
    if (!isRateIntervalMatch(match, groups) || PAIR_BREAK.test(desc)) return match
    checked += 1
    const rate = Number(groups.rate)
    const lower = Number(groups.lower)
    const upper = Number(groups.upper)
    const ratio =
      groups.num && groups.den ? `${parseCount(groups.num)}/${parseCount(groups.den)}` : null
    const matched = cited.rateEntries.some(
      (entry) =>
        sameNumber(entry.ratePct, rate) &&
        (ratio === null || entry.ratio === ratio) &&
        entry.wilson95 !== null &&
        sameNumber(entry.wilson95[0], lower) &&
        sameNumber(entry.wilson95[1], upper)
    )
    if (!matched) unmatched.push(closeUnmatched(match))
    return " ".repeat(match.length)
  })

  const intervalPattern = new RegExp(intervalCore, "gi")
  normalized = normalized.replace(intervalPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as {
      lower: string
      upper: string
      lowerPct?: string
      upperPct?: string
      unit?: string
    }
    checked += 1
    const lower = Number(groups.lower)
    const upper = Number(groups.upper)
    const intervals = isRateIntervalMatch(match, groups)
      ? cited.rateIntervals
      : cited.changeIntervals
    if (!intervals.some(([a, b]) => sameNumber(a, lower) && sameNumber(b, upper))) {
      unmatched.push(closeUnmatched(match))
    }
    return " ".repeat(match.length)
  })

  const rateParenFractionPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*(?:[nN]\s*=\s*)?(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})${parenTailPattern}(?=\s*(?:[;,)\]]|$))(?:\s*[\])])?`,
    "gi"
  )
  normalized = normalized.replace(rateParenFractionPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as { rate: string; desc?: string; num: string; den: string }
    const desc = groups.desc ?? ""
    const rate = Number(groups.rate)
    if (PAIR_BREAK.test(desc)) return match
    if (rate === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(desc)) return match
    checked += 1
    const ratio = `${parseCount(groups.num)}/${parseCount(groups.den)}`
    if (!cited.rateEntries.some((entry) => sameNumber(entry.ratePct, rate) && entry.ratio === ratio)) {
      unmatched.push(closeUnmatched(match))
    }
    return " ".repeat(match.length)
  })

  const rateInlineFractionPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%\s*(?:=|,\s*(?:or\s+)?|\s+-\s+)\s*(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})\b`,
    "gi"
  )
  normalized = normalized.replace(rateInlineFractionPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as { rate: string; num: string; den: string }
    checked += 1
    const rate = Number(groups.rate)
    const ratio = `${parseCount(groups.num)}/${parseCount(groups.den)}`
    if (!cited.rateEntries.some((entry) => sameNumber(entry.ratePct, rate) && entry.ratio === ratio)) {
      unmatched.push(match.trim())
    }
    return " ".repeat(match.length)
  })

  const fractionThenRatePattern = new RegExp(
    String.raw`\b(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})(?<desc>(?:\s+[a-z][a-z0-9'-]*){0,3})\s*(?:[\[(]\s*(?<pRate>${valuePattern})\s*%\s*[\])]|(?:=|,\s*(?:or\s+)?|\s+-\s+)\s*(?<iRate>${valuePattern})\s*%)`,
    "gi"
  )
  normalized = normalized.replace(fractionThenRatePattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as {
      num: string
      den: string
      desc?: string
      pRate?: string
      iRate?: string
    }
    const desc = groups.desc ?? ""
    if (PAIR_BREAK.test(desc)) return match
    checked += 1
    const rate = Number(groups.pRate ?? groups.iRate)
    const ratio = `${parseCount(groups.num)}/${parseCount(groups.den)}`
    if (!cited.rateEntries.some((entry) => sameNumber(entry.ratePct, rate) && entry.ratio === ratio)) {
      unmatched.push(match.trim())
    }
    return " ".repeat(match.length)
  })

  const rateDenominatorPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*[nN]\s*=\s*(?<den>${countPattern})${parenTailPattern}(?=\s*(?:[;,)\]]|$))(?:\s*[\])])?`,
    "gi"
  )
  normalized = normalized.replace(rateDenominatorPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as { rate: string; desc?: string; den: string }
    const desc = groups.desc ?? ""
    const rate = Number(groups.rate)
    if (PAIR_BREAK.test(desc)) return match
    if (rate === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(desc)) return match
    checked += 1
    const den = parseCount(groups.den)
    if (
      !cited.rateEntries.some(
        (entry) => sameNumber(entry.ratePct, rate) && entry.denominator === den
      )
    ) {
      unmatched.push(closeUnmatched(match))
    }
    return " ".repeat(match.length)
  })

  const rateOfDenominatorPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%\s+of\s+(?<den>${countPattern})(?!\s*(?:\/|\b(?:out\s+)?of\b|%))`,
    "gi"
  )
  normalized = normalized.replace(rateOfDenominatorPattern, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as { rate: string; den: string }
    const rate = Number(groups.rate)
    checked += 1
    const den = parseCount(groups.den)
    if (
      !cited.rateEntries.some(
        (entry) => sameNumber(entry.ratePct, rate) && entry.denominator === den
      )
    ) {
      unmatched.push(match.trim())
    }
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
    if (!cited.changes.some((change) => sameChange(raw, before, after, change))) {
      unmatched.push(match[0])
    }
  }

  for (const match of normalized.matchAll(/\b(\d[\d,]*)\s*\/\s*(\d[\d,]*)\b/g)) {
    checked += 1
    const ratio = `${parseCount(match[1]!)}/${parseCount(match[2]!)}`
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
