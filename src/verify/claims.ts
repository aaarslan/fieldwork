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
const DOWN = /^(?:declin\w*|decreas\w*|drop\w*|fell|fall\w*|lower(?:ed)?|down|reduc\w*|below|less|fewer|worse)\b/i
const UP = /^(?:increas\w*|ris\w*|rose|higher|up|gain\w*|rais\w*|above|more|greater|better)\b/i
const PAIR_BREAK =
  /\b(?:vs\.?|versus|to|from|and|or|but|while|whereas|compared|against|than|was|were|is|are|fell|rose|dropped|increased|reached)\b/i

type GroupAxis = "exposure" | "period" | "dedup" | "provider" | "plan" | "step"

type GroupKey =
  | "exposed"
  | "unexposed"
  | "pre"
  | "post"
  | "raw"
  | "dedup"
  | "entra"
  | "okta"
  | "google"
  | "enterprise"
  | "team"
  | "self_serve"
  | "workspace_created"
  | "identity_configured"
  | "teammate_invited"
  | "data_imported"

const GROUP_PATTERNS: { key: GroupKey; axis: GroupAxis; pattern: RegExp }[] = [
  {
    key: "unexposed",
    axis: "exposure",
    pattern: /\b(?:unexposed|non-exposed|not\s+exposed|holdouts?|held[\s-]out)\b/gi,
  },
  {
    key: "exposed",
    axis: "exposure",
    pattern: /\b(?:(?:flag|observed)-)?exposed\b/gi,
  },
  {
    key: "pre",
    axis: "period",
    pattern:
      /\bpre(?:[\s-](?:release|period|launch))?\b|\bbaseline\b|\bbefore(?:\s+(?:the\s+)?(?:release|launch|v\d[\d.]*)|\b(?=\s*(?:vs\.?|versus|[.,;)\]]|$)))/gi,
  },
  {
    key: "post",
    axis: "period",
    pattern:
      /\bpost(?:[\s-](?:release|period|launch))?\b|\bafter(?:\s+(?:the\s+)?(?:release|launch|v\d[\d.]*)|\b(?=\s*[.,;)\]]|$))/gi,
  },
  { key: "raw", axis: "dedup", pattern: /\braw\b/gi },
  { key: "dedup", axis: "dedup", pattern: /\bdeduplicated\b/gi },
  { key: "entra", axis: "provider", pattern: /\bentra\b/gi },
  { key: "okta", axis: "provider", pattern: /\bokta\b/gi },
  { key: "google", axis: "provider", pattern: /\bgoogle\b/gi },
  { key: "enterprise", axis: "plan", pattern: /\benterprise\b/gi },
  {
    key: "team",
    axis: "plan",
    pattern: /(?<!engineering\s)(?<!product\s)(?<!support\s)\bteam\b/gi,
  },
  { key: "self_serve", axis: "plan", pattern: /\bself[\s-]serve\b/gi },
  {
    key: "workspace_created",
    axis: "step",
    pattern: /\bworkspace\s+creat\w*\b|\bworkspace_created\b/gi,
  },
  {
    key: "identity_configured",
    axis: "step",
    pattern: /\bidentity\s+config\w*\b|\bidentity_configured\b/gi,
  },
  {
    key: "teammate_invited",
    axis: "step",
    pattern: /\bteammate\s+invit\w*\b|\bteammate_invited\b/gi,
  },
  {
    key: "data_imported",
    axis: "step",
    pattern: /\bdata\s+import\w*\b|\bdata_imported\b/gi,
  },
]

const KEY_TO_AXIS = new Map<GroupKey, GroupAxis>(
  GROUP_PATTERNS.map((spec) => [spec.key, spec.axis])
)

interface GroupMention {
  key: GroupKey
  axis: GroupAxis
  start: number
  end: number
}

interface RateEntry {
  ratePct: number
  numerator: number
  denominator: number
  ratio: string
  wilson95: [number, number] | null
  groups: ReadonlySet<GroupKey>
}

interface ChangeEntry {
  diffPp: number
  newcombe95: [number, number] | null
  groupA: GroupKey | null
  groupB: GroupKey | null
}

function labelToGroupKey(label: string): GroupKey | null {
  const lower = label.trim().toLowerCase()
  if (lower === "unexposed" || lower.startsWith("unexposed ")) return "unexposed"
  if (lower === "exposed" || lower.startsWith("exposed ")) return "exposed"
  if (lower === "pre" || lower.startsWith("pre ")) return "pre"
  if (lower === "post" || lower.startsWith("post ")) return "post"
  if (
    lower === "entra" ||
    lower === "okta" ||
    lower === "google" ||
    lower === "enterprise" ||
    lower === "team" ||
    lower === "self_serve" ||
    lower === "workspace_created" ||
    lower === "identity_configured" ||
    lower === "teammate_invited" ||
    lower === "data_imported"
  ) {
    return lower
  }
  return null
}

function observationBaseGroups(obs: Observation): GroupKey[] {
  const keys: GroupKey[] = []
  const { cohort, assumptions, dataset, filters } = obs.query
  if (dataset !== "deployments" && dataset !== "flag_changes") {
    if (obs.id.endsWith("-pre") || cohort.to < "2026-09-15") keys.push("pre")
    else if (obs.id.endsWith("-post") || cohort.from >= "2026-09-15") keys.push("post")
    keys.push(assumptions.dedupSignups ? "dedup" : "raw")
  }
  if (filters.idp === "entra" || filters.idp === "okta" || filters.idp === "google") {
    keys.push(filters.idp)
  }
  if (filters.plan === "enterprise" || filters.plan === "team" || filters.plan === "self_serve") {
    keys.push(filters.plan)
  }
  if (filters.flag_exposed === true) keys.push("exposed")
  if (filters.flag_exposed === false) keys.push("unexposed")
  return keys
}

function findGroupMentions(text: string): GroupMention[] {
  const accepted: GroupMention[] = []
  for (const spec of GROUP_PATTERNS) {
    for (const match of text.matchAll(spec.pattern)) {
      const start = match.index
      const end = start + match[0].length
      if (accepted.some((item) => start < item.end && end > item.start)) continue
      accepted.push({ key: spec.key, axis: spec.axis, start, end })
    }
  }
  return accepted.sort((a, b) => a.start - b.start)
}

function uniqueAxisKeys(mentions: GroupMention[]): Map<GroupAxis, GroupKey> {
  const perAxis = new Map<GroupAxis, Set<GroupKey>>()
  for (const mention of mentions) {
    const existing = perAxis.get(mention.axis)
    if (existing) existing.add(mention.key)
    else perAxis.set(mention.axis, new Set([mention.key]))
  }
  const result = new Map<GroupAxis, GroupKey>()
  for (const [axis, keys] of perAxis) {
    if (keys.size === 1) result.set(axis, [...keys][0]!)
  }
  return result
}

function citedMeasurements(observations: Observation[]) {
  const rates: number[] = []
  const changes: number[] = []
  const fractions = new Set<string>()
  const rateEntries: RateEntry[] = []
  const changeEntries: ChangeEntry[] = []
  const axisKeys = new Map<GroupAxis, Set<GroupKey>>()
  let hasCanary = false

  const recordGroups = (groups: Iterable<GroupKey>) => {
    for (const key of groups) {
      const axis = KEY_TO_AXIS.get(key)
      if (!axis) continue
      const set = axisKeys.get(axis)
      if (set) set.add(key)
      else axisKeys.set(axis, new Set([key]))
    }
  }

  for (const observation of observations) {
    if (observation.status !== "ok" && observation.status !== "stale") continue
    const baseGroups = observationBaseGroups(observation)
    for (const row of observation.rows) {
      const ratio = `${row.numerator}/${row.denominator}`
      fractions.add(ratio)
      const groups = new Set<GroupKey>(baseGroups)
      const rowKey = labelToGroupKey(row.group)
      if (rowKey) groups.add(rowKey)
      recordGroups(groups)
      const wilson95: [number, number] | null = row.wilson95
        ? [row.wilson95[0] * 100, row.wilson95[1] * 100]
        : null
      if (row.rate !== null) {
        const ratePct = row.rate * 100
        rates.push(ratePct)
        rateEntries.push({
          ratePct,
          numerator: row.numerator,
          denominator: row.denominator,
          ratio,
          wilson95,
          groups,
        })
      }
    }
    if (observation.comparison) {
      const { comparison } = observation
      const ratioA = `${comparison.numeratorA}/${comparison.denominatorA}`
      const ratioB = `${comparison.numeratorB}/${comparison.denominatorB}`
      const groupA = labelToGroupKey(comparison.labelA)
      const groupB = labelToGroupKey(comparison.labelB)
      const rowKeyA = (() => {
        const matchRow = observation.rows.find(
          (row) => `${row.numerator}/${row.denominator}` === ratioA
        )
        return matchRow ? labelToGroupKey(matchRow.group) : null
      })()
      const rowKeyB = (() => {
        const matchRow = observation.rows.find(
          (row) => `${row.numerator}/${row.denominator}` === ratioB
        )
        return matchRow ? labelToGroupKey(matchRow.group) : null
      })()
      const sharedSegmentKey =
        groupA === "pre" && groupB === "post" ? rowKeyB ?? rowKeyA : null
      const filterKeys = baseGroups.filter((k) => {
        const axis = KEY_TO_AXIS.get(k)
        return axis !== "period" && axis !== "exposure"
      })
      const groupsA = new Set<GroupKey>([
        ...filterKeys,
        ...(groupA ? [groupA] : []),
        ...(rowKeyA ? [rowKeyA] : []),
        ...(sharedSegmentKey ? [sharedSegmentKey] : []),
      ])
      const groupsB = new Set<GroupKey>([
        ...filterKeys,
        ...(groupB ? [groupB] : []),
        ...(rowKeyB ? [rowKeyB] : []),
        ...(sharedSegmentKey ? [sharedSegmentKey] : []),
      ])
      recordGroups(groupsA)
      recordGroups(groupsB)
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
          groups: groupsA,
        },
        {
          ratePct: comparison.rateB * 100,
          numerator: comparison.numeratorB,
          denominator: comparison.denominatorB,
          ratio: ratioB,
          wilson95: null,
          groups: groupsB,
        }
      )
      changes.push(comparison.diffPp)
      changeEntries.push({
        diffPp: comparison.diffPp,
        newcombe95: comparison.newcombe95,
        groupA,
        groupB,
      })
      if (observation.testId === "T5") hasCanary = true
    }
    if (observation.mixAdjusted) {
      const mix = observation.mixAdjusted
      rates.push(mix.rawPreRate * 100, mix.rawPostRate * 100, mix.adjustedPostRate * 100)
      rateEntries.push(
        {
          ratePct: mix.rawPreRate * 100,
          numerator: 0,
          denominator: 0,
          ratio: "",
          wilson95: null,
          groups: new Set<GroupKey>(["pre"]),
        },
        {
          ratePct: mix.rawPostRate * 100,
          numerator: 0,
          denominator: 0,
          ratio: "",
          wilson95: null,
          groups: new Set<GroupKey>(["post"]),
        },
        {
          ratePct: mix.adjustedPostRate * 100,
          numerator: 0,
          denominator: 0,
          ratio: "",
          wilson95: null,
          groups: new Set<GroupKey>(),
        }
      )
      recordGroups(["pre", "post"])
      for (const value of [mix.rawDiffPp, mix.adjustedDiffPp, mix.mixExplainedPp, mix.residualPp]) {
        changes.push(value)
        changeEntries.push({
          diffPp: value,
          newcombe95: null,
          groupA: null,
          groupB: null,
        })
      }
    }
  }

  const activeAxes = new Set<GroupAxis>()
  for (const [axis, keys] of axisKeys) {
    if (keys.size >= 2) activeAxes.add(axis)
  }

  return {
    rates,
    changes,
    fractions,
    rateEntries,
    changeEntries,
    activeAxes,
    measuredAxes: new Set(axisKeys.keys()),
    hasCanary,
  }
}

function direction(prefix: string, suffix: string) {
  const trailingVerb =
    prefix.match(/([a-z]+)\s+(?:by\s+|of\s+)?(?:about\s+|approximately\s+|roughly\s+|nearly\s+|almost\s+)?$/i)?.[1] ??
    ""
  if (DOWN.test(trailingVerb) || DOWN.test(suffix.trimStart())) return -1
  if (UP.test(trailingVerb) || UP.test(suffix.trimStart())) return 1
  if (/\b(?:trail\w*|lag\w*|underperform\w*)\s+[^.;,]{1,40}\bby\s*$/i.test(prefix)) return -1
  if (/\b(?:outperform\w*|exceed\w*|beat\w*|surpass\w*|led|lead\w*)\s+[^.;,]{1,40}\bby\s*$/i.test(prefix)) return 1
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

function matchesGroups(
  entryGroups: ReadonlySet<GroupKey>,
  required: Map<GroupAxis, GroupKey>,
  activeAxes: ReadonlySet<GroupAxis>
) {
  for (const [axis, key] of required) {
    if (!activeAxes.has(axis)) continue
    let entryHasAxis = false
    for (const entryKey of entryGroups) {
      if (KEY_TO_AXIS.get(entryKey) === axis) {
        entryHasAxis = true
        break
      }
    }
    if (entryHasAxis && !entryGroups.has(key)) return false
  }
  return true
}

function inferRateGroups(
  original: string,
  start: number,
  end: number,
  activeAxes: ReadonlySet<GroupAxis>
): Map<GroupAxis, GroupKey> {
  const bound = new Map<GroupAxis, GroupKey>()
  const assignFrom = (text: string) => {
    for (const [axis, key] of uniqueAxisKeys(findGroupMentions(text))) {
      if (activeAxes.has(axis) && !bound.has(axis)) bound.set(axis, key)
    }
  }

  // 1. Mentions inside the matched rate/fraction expression itself
  assignFrom(original.slice(start, end))

  // 2. Immediate post-span label before any clause/comparison break or next number
  const postSlice = original.slice(end, Math.min(original.length, end + 45))
  const postBoundary = postSlice.search(
    /[.,;:()[\]\d]|\b(?:vs\.?|versus|to|from|and|or|but|while|whereas|compared|than|instead|rather|with|without)\b/i
  )
  assignFrom(postBoundary === -1 ? postSlice : postSlice.slice(0, postBoundary))

  // 3. Immediate pre-span fragment (back to last comma/clause/comparison break or earlier rate/fraction)
  const preWindowStart = Math.max(0, start - 160)
  const preWindow = original.slice(preWindowStart, start)
  const lastHardIdx = (() => {
    let idx = -1
    const hardPattern =
      /(?<!\d)\.(?!\d)|[;,()[\]%/]|\b(?:vs\.?|versus|while|whereas|but|and|compared|than|instead|rather)\b/gi
    for (const m of preWindow.matchAll(hardPattern)) {
      if (m[0] === "." && /vs$/i.test(preWindow.slice(0, m.index))) continue
      idx = Math.max(idx, m.index + m[0].length)
    }
    return idx
  })()
  const immediateFragment = preWindow.slice(lastHardIdx === -1 ? 0 : lastHardIdx)
  assignFrom(immediateFragment)

  // 4. Parent clause fallback across a comma when no other rate/fraction or paren intervened
  const lastClauseIdx = (() => {
    let idx = -1
    const clausePattern =
      /(?<!\d)\.(?!\d)|[;()[\]%/]|\b(?:vs\.?|versus|while|whereas|but|and|compared|than|instead|rather)\b/gi
    for (const m of preWindow.matchAll(clausePattern)) {
      if (m[0] === "." && /vs$/i.test(preWindow.slice(0, m.index))) continue
      idx = Math.max(idx, m.index + m[0].length)
    }
    return idx
  })()
  if (lastClauseIdx < lastHardIdx) {
    const parentClause = preWindow.slice(lastClauseIdx === -1 ? 0 : lastClauseIdx)
    assignFrom(parentClause)
  }

  return bound
}

function clauseBounds(original: string, start: number, end: number) {
  let clauseStart = 0
  const startPattern = /(?<!\d)\.(?!\d)|[?!\n;]|,\s*(?:but|while|whereas)\b/gi
  for (const m of original.slice(0, start).matchAll(startPattern)) {
    if (m[0] === "." && /vs$/i.test(original.slice(0, m.index))) continue
    clauseStart = m.index + m[0].length
  }
  let clauseEnd = original.length
  const endPattern = /(?<!\d)\.(?!\d)|[?!\n]|,\s*(?:but|while|whereas)\b/gi
  for (const m of original.slice(end).matchAll(endPattern)) {
    if (m[0] === "." && /vs$/i.test(original.slice(0, end + m.index))) continue
    clauseEnd = end + m.index
    break
  }
  return { sentStart: clauseStart, sentEnd: clauseEnd }
}

function isReferenceRole(textBeforeMention: string) {
  return /\b(?:than|vs\.?|versus|compared\s+(?:with|to)|relative\s+to|below|above|from)\s+(?:in\s+|for\s+|among\s+|the\s+|eligible\s+|recorded\s+|observed\s+)*$/i.test(
    textBeforeMention
  )
}

function inferComparisonOrientation(
  original: string,
  start: number,
  end: number,
  entry: ChangeEntry
): 1 | -1 | 0 {
  if (!entry.groupA || !entry.groupB || entry.groupA === entry.groupB) return 1
  const { sentStart, sentEnd } = clauseBounds(original, start, end)
  const beforeSent = original.slice(sentStart, start)
  const afterSent = original.slice(end, sentEnd)
  const relevant = (m: GroupMention) => m.key === entry.groupA || m.key === entry.groupB
  const beforeMentions = findGroupMentions(beforeSent).filter(relevant)
  const afterMentions = findGroupMentions(afterSent).filter(relevant)

  const orientPair = (subject: GroupKey, reference: GroupKey): 1 | -1 | 0 => {
    if (subject === entry.groupB && reference === entry.groupA) return 1
    if (subject === entry.groupA && reference === entry.groupB) return -1
    return 0
  }

  // Case 1: Group before the change compared against group after the change
  if (beforeMentions.length > 0 && afterMentions.length > 0) {
    const subject = beforeMentions.at(-1)!.key
    const reference = afterMentions[0]!.key
    const o = orientPair(subject, reference)
    if (o !== 0) return o
  }

  // Case 2: Both groups appear after the change ("42.0 pp lower in unexposed than exposed" / "from A to B")
  if (beforeMentions.length === 0 && afterMentions.length >= 2) {
    const first = afterMentions[0]!
    const second = afterMentions.find((m) => m.key !== first.key)
    if (second) {
      const beforeFirst = afterSent.slice(0, first.start)
      const between = afterSent.slice(first.end, second.start)
      if (/^\s*\/\s*$/.test(between)) return 1
      if (/\bfrom\b/i.test(beforeFirst) && /\bto\b/i.test(between)) {
        return orientPair(second.key, first.key)
      }
      if (/\bbetween\b/i.test(beforeFirst) && /\band\b/i.test(between)) {
        return 0
      }
      return orientPair(first.key, second.key)
    }
  }

  // Case 3: Both groups appear before the change ("22.9% exposed vs 64.9% unexposed (-42.0 pp)")
  if (beforeMentions.length >= 2) {
    const last = beforeMentions.at(-1)!
    const prev = [...beforeMentions].reverse().find((m) => m.key !== last.key)
    if (prev) {
      const beforePrev = beforeSent.slice(0, prev.start)
      const between = beforeSent.slice(prev.end, last.start)
      if (/^\s*\/\s*$/.test(between)) return 1
      if (
        /\b(?:compared\s+(?:with|to)|relative\s+to)\s+(?:in\s+|for\s+|among\s+|the\s+|eligible\s+)*$/i.test(
          beforePrev
        )
      ) {
        return orientPair(last.key, prev.key)
      }
      if (/\bfrom\b/i.test(beforePrev) && /\bto\b/i.test(between)) {
        return orientPair(last.key, prev.key)
      }
      if (/\bbetween\b/i.test(beforePrev) && /\band\b/i.test(between)) {
        return 0
      }
      return orientPair(prev.key, last.key)
    }
  }

  // Case 4: Single exposure-arm mention in the clause — check whether it is subject or reference
  if (entry.groupA === "unexposed" && entry.groupB === "exposed") {
    if (beforeMentions.length === 1 && afterMentions.length === 0) {
      const only = beforeMentions[0]!
      const textBeforeOnly = beforeSent.slice(0, only.start)
      if (isReferenceRole(textBeforeOnly)) {
        return only.key === entry.groupA ? 1 : -1
      }
      return only.key === entry.groupB ? 1 : -1
    }
    if (beforeMentions.length === 0 && afterMentions.length === 1) {
      const only = afterMentions[0]!
      const textBeforeOnly = afterSent.slice(0, only.start)
      if (isReferenceRole(textBeforeOnly)) {
        return only.key === entry.groupA ? 1 : -1
      }
      return only.key === entry.groupB ? 1 : -1
    }
  }

  return 1
}

function closeUnmatched(match: string) {
  const trimmed = match.trim()
  const parens = (trimmed.match(/\(/g) ?? []).length - (trimmed.match(/\)/g) ?? []).length
  if (parens > 0) return `${trimmed}${")".repeat(parens)}`
  const brackets = (trimmed.match(/\[/g) ?? []).length - (trimmed.match(/\]/g) ?? []).length
  if (brackets > 0) return `${trimmed}${"]".repeat(brackets)}`
  return trimmed
}

function intervalKind(
  match: string,
  groups: { lowerPct?: string; upperPct?: string; unit?: string }
): "rate" | "change" | null {
  const rate = groups.unit === "%" || groups.lowerPct || groups.upperPct ||
    /wilson|(?:CI|interval)\s+for\s+(?:the\s+)?rate/i.test(match)
  const change = (groups.unit && groups.unit !== "%") ||
    /newcombe|(?:CI|interval)\s+for\s+(?:the\s+)?(?:difference|gap|change)/i.test(match)
  if (rate && change) return null
  return rate ? "rate" : "change"
}

export function verifyNumbersAgainstObservations(
  text: string,
  citedObservations: Observation[]
): { passed: boolean; unmatched: string[]; checked: number } {
  const cited = citedMeasurements(citedObservations)
  const unmatched: string[] = []
  let checked = 0
  const original = text.replaceAll("−", "-").replaceAll(/[–—]/g, "-")
  let normalized = original
  const unitPattern = String.raw`%|pp\b|percentage[ -]points?\b`
  const valuePattern = String.raw`[+-]?\d+(?:\.\d+)?`
  const countPattern = String.raw`\d[\d,]*`
  const ratioSep = String.raw`(?:\/|\b(?:out\s+)?of\b)`
  const descPattern = String.raw`(?:\s+[a-z][a-z0-9'-]*){0,4}`
  const parenTailPattern = String.raw`(?:\s+[a-z][a-z0-9'-]*){0,3}`
  const intervalCore = String.raw`95\s*%\s*(?:(?:newcombe|wilson)\s+)?(?:CI|confidence interval|interval)(?:\s+for\s+(?:the\s+)?(?:difference|gap|change|rate))?\s*:?\s*[\[(]?(?<lower>${valuePattern})\s*(?<lowerPct>%)?\s*(?:,|to|-)\s*(?<upper>${valuePattern})\s*(?<upperPct>%)?\s*[\])]?(?:\s*(?<unit>${unitPattern}))?`
  const changeAfterPattern = String.raw`(?:\s+(?:lower|higher|down|up|below|above|less|more|difference|gap|drop|decline|shift|change|reduction|increase|gain|effect|residual)){0,2}`

  // Check directional consistency of explicit "fell/rose from X% ... to Y%" transitions
  const transitionPattern = new RegExp(
    String.raw`\b(?<verb>fell|fall\w*|drop\w*|declin\w*|decreas\w*|reduc\w*|rose|ris\w*|increas\w*|grew|grow\w*|climb\w*)\s+(?:by\s+\S+\s+(?:pp|percentage[ -]points?)\s+)?from\s+(?<fromVal>${valuePattern})\s*%(?:[^.;]{0,36}?)\s+to\s+(?<toVal>${valuePattern})\s*%`,
    "gi"
  )
  for (const m of original.matchAll(transitionPattern)) {
    const verb = m.groups!.verb!
    const fromVal = Number(m.groups!.fromVal)
    const toVal = Number(m.groups!.toVal)
    const expectedDir = DOWN.test(verb) ? -1 : UP.test(verb) ? 1 : 0
    if (expectedDir === -1 && toVal > fromVal + MATCH_TOLERANCE) unmatched.push(m[0].trim())
    if (expectedDir === 1 && toVal < fromVal - MATCH_TOLERANCE) unmatched.push(m[0].trim())
  }

  const matchesChangeEntry = (
    entry: ChangeEntry,
    raw: string,
    offset: number,
    end: number,
    after: string,
    ci?: [number, number]
  ) => {
    const before = original.slice(Math.max(0, offset - 64), offset)
    const orient = inferComparisonOrientation(original, offset, end, entry)
    const orientations: (1 | -1)[] = orient === 0 ? [1, -1] : [orient]
    return orientations.some((dir) => {
      const expectedDiff = entry.diffPp * dir
      if (!sameChange(raw, before, after, expectedDiff)) return false
      if (!ci) return true
      if (!entry.newcombe95) return false
      const expectedCi: [number, number] =
        dir === 1
          ? entry.newcombe95
          : [-entry.newcombe95[1], -entry.newcombe95[0]]
      return sameNumber(expectedCi[0], ci[0]) && sameNumber(expectedCi[1], ci[1])
    })
  }

  const replaceChangeWithInterval = (pattern: RegExp) => {
    normalized = normalized.replace(pattern, (match: string, ...args: unknown[]) => {
      const offset = args.at(-3) as number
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
      const lower = Number(groups.lower)
      const upper = Number(groups.upper)
      const matched =
        intervalKind(match, groups) === "change" &&
        cited.changeEntries.some((entry) =>
          matchesChangeEntry(
            entry,
            groups.val,
            offset,
            offset + match.length,
            groups.after ?? "",
            [lower, upper]
          )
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

  const replaceRateWithInterval = (pattern: RegExp) => {
    normalized = normalized.replace(pattern, (match: string, ...args: unknown[]) => {
      const offset = args.at(-3) as number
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
      if (intervalKind(match, groups) !== "rate" || PAIR_BREAK.test(desc)) return match
      checked += 1
      const rate = Number(groups.rate)
      const lower = Number(groups.lower)
      const upper = Number(groups.upper)
      const ratio =
        groups.num && groups.den ? `${parseCount(groups.num)}/${parseCount(groups.den)}` : null
      const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
      const matched = cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          (ratio === null || entry.ratio === ratio) &&
          entry.wilson95 !== null &&
          sameNumber(entry.wilson95[0], lower) &&
          sameNumber(entry.wilson95[1], upper) &&
          matchesGroups(entry.groups, required, cited.activeAxes)
      )
      if (!matched) unmatched.push(closeUnmatched(match))
      return " ".repeat(match.length)
    })
  }

  replaceRateWithInterval(
    new RegExp(
      String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*(?:(?:[nN]\s*=\s*)?(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})${parenTailPattern}\s*[;,]\s*)?${intervalCore}\s*[\])]`,
      "gi"
    )
  )
  replaceRateWithInterval(
    new RegExp(
      String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[;,]\s*${intervalCore}`,
      "gi"
    )
  )

  const intervalPattern = new RegExp(intervalCore, "gi")
  normalized = normalized.replace(intervalPattern, (match: string, ...args: unknown[]) => {
    const offset = args.at(-3) as number
    const end = offset + match.length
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
    const matchesInterval = (interval: [number, number]) =>
      sameNumber(interval[0], lower) && sameNumber(interval[1], upper)
    const kind = intervalKind(match, groups)
    let matched = false
    if (kind === "rate") {
      const required = inferRateGroups(original, offset, end, cited.measuredAxes)
      matched = cited.rateEntries.some((entry) =>
        entry.wilson95 !== null &&
        matchesInterval(entry.wilson95) &&
        [...required.values()].every((key) => entry.groups.has(key))
      )
    } else if (kind === "change") {
      matched = cited.changeEntries.some((entry) => {
        if (!entry.newcombe95) return false
        const orientation = inferComparisonOrientation(original, offset, end, entry)
        const [a, b] = entry.newcombe95
        return (orientation !== -1 && matchesInterval([a, b])) ||
          (orientation !== 1 && matchesInterval([-b, -a]))
      })
    }
    if (!matched) unmatched.push(closeUnmatched(match))
    return " ".repeat(match.length)
  })

  const rateParenFractionPattern = new RegExp(
      String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*(?:[nN]\s*=\s*)?(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})${parenTailPattern}(?=\s*(?:[;,)\]]|$))(?:\s*[\])])?`,
    "gi"
  )
  normalized = normalized.replace(rateParenFractionPattern, (match: string, ...args: unknown[]) => {
    const offset = args.at(-3) as number
    const groups = args.at(-1) as { rate: string; desc?: string; num: string; den: string }
    const desc = groups.desc ?? ""
    const rate = Number(groups.rate)
    if (PAIR_BREAK.test(desc)) return match
    if (rate === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(desc)) return match
    checked += 1
    const ratio = `${parseCount(groups.num)}/${parseCount(groups.den)}`
    const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
    if (
      !cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          entry.ratio === ratio &&
          matchesGroups(entry.groups, required, cited.activeAxes)
      )
    ) {
      unmatched.push(closeUnmatched(match))
    }
    return " ".repeat(match.length)
  })

  const rateInlineFractionPattern = new RegExp(
    String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%\s*(?:=|,\s*(?:or\s+)?|\s+-\s+)\s*(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})\b`,
    "gi"
  )
  normalized = normalized.replace(rateInlineFractionPattern, (match: string, ...args: unknown[]) => {
    const offset = args.at(-3) as number
    const groups = args.at(-1) as { rate: string; num: string; den: string }
    checked += 1
    const rate = Number(groups.rate)
    const ratio = `${parseCount(groups.num)}/${parseCount(groups.den)}`
    const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
    if (
      !cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          entry.ratio === ratio &&
          matchesGroups(entry.groups, required, cited.activeAxes)
      )
    ) {
      unmatched.push(match.trim())
    }
    return " ".repeat(match.length)
  })

  const fractionThenRatePattern = new RegExp(
    String.raw`\b(?<num>${countPattern})\s*${ratioSep}\s*(?<den>${countPattern})(?<desc>(?:\s+[a-z][a-z0-9'-]*){0,3})\s*(?:[\[(]\s*(?<pRate>${valuePattern})\s*%\s*[\])]|(?:=|,\s*(?:or\s+)?|\s+-\s+)\s*(?<iRate>${valuePattern})\s*%)`,
    "gi"
  )
  normalized = normalized.replace(fractionThenRatePattern, (match: string, ...args: unknown[]) => {
    const offset = args.at(-3) as number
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
    const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
    if (
      !cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          entry.ratio === ratio &&
          matchesGroups(entry.groups, required, cited.activeAxes)
      )
    ) {
      unmatched.push(match.trim())
    }
    return " ".repeat(match.length)
  })

  const rateDenominatorPattern = new RegExp(
      String.raw`(?<![\w.,])(?<rate>${valuePattern})\s*%(?<desc>${descPattern})\s*[\[(]\s*[nN]\s*=\s*(?<den>${countPattern})${parenTailPattern}(?=\s*(?:[;,)\]]|$))(?:\s*[\])])?`,
    "gi"
  )
  normalized = normalized.replace(rateDenominatorPattern, (match: string, ...args: unknown[]) => {
    const offset = args.at(-3) as number
    const groups = args.at(-1) as { rate: string; desc?: string; den: string }
    const desc = groups.desc ?? ""
    const rate = Number(groups.rate)
    if (PAIR_BREAK.test(desc)) return match
    if (rate === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(desc)) return match
    checked += 1
    const den = parseCount(groups.den)
    const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
    if (
      !cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          entry.denominator === den &&
          matchesGroups(entry.groups, required, cited.activeAxes)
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
    const offset = args.at(-3) as number
    const groups = args.at(-1) as { rate: string; den: string }
    const rate = Number(groups.rate)
    checked += 1
    const den = parseCount(groups.den)
    const required = inferRateGroups(original, offset, offset + match.length, cited.activeAxes)
    if (
      !cited.rateEntries.some(
        (entry) =>
          sameNumber(entry.ratePct, rate) &&
          entry.denominator === den &&
          matchesGroups(entry.groups, required, cited.activeAxes)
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
    const start = match.index
    const end = start + match[0].length
    const after = original.slice(end)
    if (unit === "%") {
      if (value === 95 && /^\s*(?:CI\b|Newcombe\b|Wilson\b|confidence\b|interval\b)/i.test(after)) continue
      checked += 1
      if (value === 50 && cited.hasCanary && /^\s*(?:rollout|canary)\b/i.test(after)) continue
      const required = inferRateGroups(original, start, end, cited.activeAxes)
      const matched =
        required.size > 0
          ? cited.rateEntries.some(
              (entry) =>
                sameNumber(entry.ratePct, value) &&
                matchesGroups(entry.groups, required, cited.activeAxes)
            )
          : cited.rates.some((rate) => sameNumber(rate, value))
      if (!matched) unmatched.push(match[0])
      continue
    }

    checked += 1
    const matched = cited.changeEntries.some((entry) =>
      matchesChangeEntry(entry, raw, start, end, after)
    )
    if (!matched) unmatched.push(match[0])
  }

  for (const match of normalized.matchAll(/\b(\d[\d,]*)\s*\/\s*(\d[\d,]*)\b/g)) {
    checked += 1
    const ratio = `${parseCount(match[1]!)}/${parseCount(match[2]!)}`
    const start = match.index
    const end = start + match[0].length
    const required = inferRateGroups(original, start, end, cited.activeAxes)
    const matched =
      required.size > 0
        ? cited.rateEntries.some(
            (entry) =>
              entry.ratio === ratio && matchesGroups(entry.groups, required, cited.activeAxes)
          )
        : cited.fractions.has(ratio)
    if (!matched) unmatched.push(match[0])
  }

  return { passed: unmatched.length === 0, unmatched, checked }
}

export function verifyClaimsDeterministically(params: {
  rawClaims: RawClaimInput[]
  observations: Observation[]
  recommendations: Recommendation[]
  pack: CompactPack
  excludedSources?: ReadonlySet<string>
  assumptionsModified?: boolean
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
    const proseStaleUnderCounterfactual =
      Boolean(params.assumptionsModified) && !numCheck.passed
    const numbersPassed = numCheck.passed || proseStaleUnderCounterfactual
    checks.push({
      rule: "numbers-grounded",
      passed: numbersPassed,
      detail: numCheck.passed
        ? "All quantitative values match cited observations."
        : proseStaleUnderCounterfactual
          ? "Recorded prose cites baseline 14d/4w deduplicated numbers; verdict recomputed from updated observations."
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
    if (!hasEvidenceIds || hasUnavailable || !numbersPassed) {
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
