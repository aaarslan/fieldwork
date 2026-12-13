import {
  FUNNEL_STAGE_VALUES,
  type CompactPack,
  type FunnelStage,
  type Observation,
  type QueryFilters,
  type QueryResultRow,
  type QuerySpec,
  type SampleRow,
  type SourceId,
} from "@/domain/schemas"
import { materializePack, type MaterializedAccount, type MaterializedPack } from "@/data/pack"
import { mondayOfUtcWeek } from "@/data/prng"
import { computeMixAdjustedComparison } from "./standardize"
import { newcombeDiffIntervalPp, round2, round4, wilsonInterval } from "./stats"

export interface ExecuteQueryOptions {
  excludedSources?: ReadonlySet<SourceId>
  observationId?: string
  title?: string
  testId?: string | null
  introducedAtSeq?: number
}

export function requiredSourcesForQuery(spec: QuerySpec): SourceId[] {
  const required = new Set<SourceId>()
  if (spec.dataset === "accounts" || spec.dataset === "events") {
    required.add("events_accounts")
  } else if (
    spec.dataset === "deployments" ||
    spec.dataset === "flag_changes"
  ) {
    required.add("deployments_flags")
  } else if (spec.dataset === "support_tickets") {
    required.add("support_tickets")
    if (
      spec.metric === "ticket_rate" ||
      spec.filters.flag_exposed !== null ||
      spec.groupBy === "flag_exposed" ||
      spec.filters.plan !== null ||
      spec.filters.idp !== null
    ) {
      required.add("events_accounts")
    }
  }
  if (
    spec.filters.flag_exposed !== null ||
    spec.groupBy === "flag_exposed"
  ) {
    required.add("deployments_flags")
  }
  return Array.from(required)
}

function matchesAccountFilters(
  account: MaterializedAccount,
  filters: QueryFilters
): boolean {
  if (filters.plan !== null && account.plan !== filters.plan) return false
  if (filters.channel !== null && account.channel !== filters.channel)
    return false
  if (filters.idp !== null && account.idp !== filters.idp) return false
  if (
    filters.sso_required !== null &&
    account.sso_required !== filters.sso_required
  ) {
    return false
  }
  if (filters.flag_exposed !== null) {
    if (account.flagExposed === null) return false
    if (account.flagExposed !== filters.flag_exposed) return false
  }
  if (
    filters.client_version !== null &&
    account.client_version !== filters.client_version
  ) {
    return false
  }
  return true
}

function groupKeyForAccount(
  account: MaterializedAccount,
  groupBy: QuerySpec["groupBy"]
): string {
  if (groupBy === null) return "all"
  if (groupBy === "cohort_week") {
    return mondayOfUtcWeek(account.signup_at)
  }
  if (groupBy === "flag_exposed") {
    return account.flagExposed === null
      ? "unknown"
      : account.flagExposed
        ? "exposed"
        : "unexposed"
  }
  if (groupBy === "sso_required") {
    return account.sso_required ? "sso_required" : "no_sso"
  }
  if (groupBy === "stage") {
    return "all"
  }
  return String(account[groupBy])
}

export function isSsoLoginTicket(subject: string, body: string, tags: string[]): boolean {
  if (tags.includes("sso")) return true
  const text = `${subject}\n${body}`
  return /\b(sso|entra|okta|saml|aadsts|redirect_uri|callback)\b/i.test(text)
}

function withinWindow(
  account: MaterializedAccount,
  stage: FunnelStage,
  windowDays: number
): boolean {
  const stageMs = account.stageFirstMs[stage]
  if (stageMs === undefined) return false
  const diff = stageMs - account.firstSignupEventMs
  return diff >= 0 && diff <= windowDays * 86_400_000
}

export function toSqlEquivalent(spec: QuerySpec): string {
  const where: string[] = []
  where.push(
    `cohort_date BETWEEN '${spec.cohort.from}' AND '${spec.cohort.to}'`
  )
  if (spec.assumptions.excludeInternal) where.push("a.is_internal = FALSE")
  if (spec.filters.plan) where.push(`a.plan = '${spec.filters.plan}'`)
  if (spec.filters.channel) where.push(`a.channel = '${spec.filters.channel}'`)
  if (spec.filters.idp) where.push(`a.idp = '${spec.filters.idp}'`)
  if (spec.filters.sso_required !== null)
    where.push(`a.sso_required = ${spec.filters.sso_required ? "TRUE" : "FALSE"}`)
  if (spec.filters.flag_exposed !== null)
    where.push(`f.flag_exposed = ${spec.filters.flag_exposed ? "TRUE" : "FALSE"}`)
  if (spec.filters.client_version)
    where.push(`a.client_version = '${spec.filters.client_version}'`)

  const groupExpr =
    spec.groupBy === "cohort_week"
      ? "DATE_TRUNC('week', cohort_ts)"
      : spec.groupBy
        ? spec.groupBy
        : null

  if (spec.metric === "onboarding_completion") {
    const denExpr = spec.assumptions.dedupSignups
      ? "COUNT(DISTINCT a.account_id)"
      : "COUNT(e_signup.event_id)"
    const numExpr = `COUNT(DISTINCT CASE WHEN e_done.ts <= first_signup_ts + INTERVAL '${spec.assumptions.windowDays} days' THEN a.account_id END)`
    return [
      `SELECT ${groupExpr ? `${groupExpr} AS group_key, ` : ""}${numExpr} AS numerator, ${denExpr} AS denominator, ROUND(100.0 * ${numExpr} / NULLIF(${denExpr}, 0), 2) AS rate_pct`,
      `FROM ${spec.assumptions.dedupSignups ? "dedup_account_signups a" : "signup_events e_signup JOIN accounts a USING (account_id)"}`,
      spec.filters.flag_exposed !== null || spec.groupBy === "flag_exposed"
        ? "JOIN flag_exposure('auth.sso_redirect_v2') f USING (account_id)"
        : null,
      `WHERE ${where.join(" AND ")}`,
      groupExpr ? `GROUP BY ${groupExpr} ORDER BY ${groupExpr}` : null,
    ]
      .filter(Boolean)
      .join("\n")
  }

  if (spec.metric === "stage_conversion") {
    return [
      `SELECT stage, COUNT(DISTINCT a.account_id) FILTER (WHERE reached_within_${spec.assumptions.windowDays}d) AS numerator, COUNT(DISTINCT a.account_id) AS denominator`,
      `FROM dedup_account_signups a`,
      `CROSS JOIN UNNEST(ARRAY['signup_completed','workspace_created','identity_configured','data_imported','teammate_invited','onboarding_completed']) AS stage`,
      `WHERE ${where.join(" AND ")}`,
      `GROUP BY stage`,
    ].join("\n")
  }

  if (spec.metric === "ticket_rate") {
    return [
      `SELECT ${groupExpr ? `${groupExpr} AS group_key, ` : ""}COUNT(DISTINCT CASE WHEN is_sso_login_ticket(t) THEN a.account_id END) AS numerator, COUNT(DISTINCT a.account_id) AS denominator`,
      `FROM dedup_account_signups a LEFT JOIN support_tickets t ON t.account_id = a.account_id`,
      spec.filters.flag_exposed !== null || spec.groupBy === "flag_exposed"
        ? "JOIN flag_exposure('auth.sso_redirect_v2') f USING (account_id)"
        : null,
      `WHERE ${where.join(" AND ")}`,
      groupExpr ? `GROUP BY ${groupExpr}` : null,
    ]
      .filter(Boolean)
      .join("\n")
  }

  return [
    `SELECT ${groupExpr ? `${groupExpr} AS group_key, ` : ""}COUNT(*) AS count`,
    `FROM ${spec.dataset}`,
    `WHERE ${where.join(" AND ")}`,
    groupExpr ? `GROUP BY ${groupExpr}` : null,
  ]
    .filter(Boolean)
    .join("\n")
}

export function executeQuery(
  packOrMaterialized: CompactPack | MaterializedPack,
  spec: QuerySpec,
  options: ExecuteQueryOptions = {}
): Observation {
  const excluded = options.excludedSources ?? new Set<SourceId>()
  const mat =
    "accountById" in packOrMaterialized
      ? packOrMaterialized
      : materializePack(packOrMaterialized, {
          flagsAvailable: !excluded.has("deployments_flags"),
        })
  const raw = mat.raw
  const sourceIds = requiredSourcesForQuery(spec)
  const missingSources = sourceIds.filter((s) => excluded.has(s))

  const baseObs = {
    id: options.observationId ?? "obs-adhoc",
    kind: "computed_observation" as const,
    title: options.title ?? `${spec.metric} (${spec.cohort.from}..${spec.cohort.to})`,
    testId: options.testId ?? null,
    query: spec,
    sqlEquivalent: toSqlEquivalent(spec),
    sourceIds,
    packSha256: raw.packSha256,
    introducedAtSeq: options.introducedAtSeq ?? 0,
  }

  if (missingSources.length > 0) {
    return {
      ...baseObs,
      rows: [],
      comparison: null,
      mixAdjusted: null,
      status: "unavailable",
      unavailableReason: `Excluded source(s): ${missingSources.join(", ")}`,
      freshnessNote: null,
      sampleRows: [],
    }
  }

  const staleNotes = sourceIds
    .map((id) => raw.sources[id])
    .filter((s) => s.isStale)
    .map((s) => s.freshnessNote)
  const hasStale = staleNotes.length > 0
  const freshnessNote =
    staleNotes.length > 0
      ? staleNotes.join(" ")
      : sourceIds.map((id) => `${id}: through ${raw.sources[id].coverageEnd}`).join(" | ")

  const selectCohortAccounts = (from: string, to: string) =>
    mat.accounts.filter((acc) => {
      if (spec.assumptions.excludeInternal && acc.is_internal) return false
      const d = acc.signup_at.slice(0, 10)
      if (d < from || d > to) return false
      return matchesAccountFilters(acc, spec.filters)
    })

  const cohortAccounts = selectCohortAccounts(spec.cohort.from, spec.cohort.to)
  const rows: QueryResultRow[] = []
  let sampleRows: SampleRow[] = []

  if (spec.metric === "onboarding_completion") {
    const groups = new Map<string, { num: number; den: number }>()
    if (spec.assumptions.dedupSignups) {
      for (const acc of cohortAccounts) {
        const key = groupKeyForAccount(acc, spec.groupBy)
        const bucket = groups.get(key) ?? { num: 0, den: 0 }
        bucket.den += 1
        if (
          withinWindow(
            acc,
            "onboarding_completed",
            spec.assumptions.windowDays
          )
        ) {
          bucket.num += 1
        }
        groups.set(key, bucket)
      }
    } else {
      // Raw signup_completed event denominator vs distinct completed numerator
      const completedSeen = new Set<string>()
      for (const evt of mat.events) {
        if (evt.name !== "signup_completed") continue
        const acc = mat.accountById.get(evt.account_id)
        if (!acc) continue
        if (spec.assumptions.excludeInternal && acc.is_internal) continue
        const d = evt.ts.slice(0, 10)
        if (d < spec.cohort.from || d > spec.cohort.to) continue
        if (!matchesAccountFilters(acc, spec.filters)) continue
        const key = groupKeyForAccount(acc, spec.groupBy)
        const bucket = groups.get(key) ?? { num: 0, den: 0 }
        bucket.den += 1
        if (
          !completedSeen.has(acc.account_id) &&
          withinWindow(
            acc,
            "onboarding_completed",
            spec.assumptions.windowDays
          )
        ) {
          completedSeen.add(acc.account_id)
          bucket.num += 1
        }
        groups.set(key, bucket)
      }
    }

    for (const key of Array.from(groups.keys()).sort()) {
      const { num, den } = groups.get(key)!
      const rate = den > 0 ? round4(num / den) : null
      rows.push({
        group: key,
        numerator: num,
        denominator: den,
        rate,
        wilson95: den > 0 ? wilsonInterval(num, den) : null,
      })
    }

    sampleRows = cohortAccounts.slice(0, 15).map((a) => ({
      account_id: a.account_id,
      company_name: a.company_name,
      plan: a.plan,
      channel: a.channel,
      idp: a.idp,
      sso_required: a.sso_required,
      flag_exposed: a.flagExposed,
      signup_date: a.signup_at.slice(0, 10),
      completed_in_window: withinWindow(
        a,
        "onboarding_completed",
        spec.assumptions.windowDays
      ),
    }))
  } else if (spec.metric === "stage_conversion") {
    const stages: readonly FunnelStage[] = spec.stage
      ? [spec.stage]
      : FUNNEL_STAGE_VALUES
    const den = cohortAccounts.length
    for (const stage of stages) {
      let num = 0
      for (const acc of cohortAccounts) {
        if (withinWindow(acc, stage, spec.assumptions.windowDays)) num += 1
      }
      rows.push({
        group: stage,
        numerator: num,
        denominator: den,
        rate: den > 0 ? round4(num / den) : null,
        wilson95: den > 0 ? wilsonInterval(num, den) : null,
      })
    }
    sampleRows = cohortAccounts.slice(0, 15).map((a) => ({
      account_id: a.account_id,
      plan: a.plan,
      idp: a.idp,
      flag_exposed: a.flagExposed,
      workspace_created: withinWindow(a, "workspace_created", spec.assumptions.windowDays),
      identity_configured: withinWindow(a, "identity_configured", spec.assumptions.windowDays),
      onboarding_completed: withinWindow(a, "onboarding_completed", spec.assumptions.windowDays),
    }))
  } else if (spec.metric === "ticket_rate") {
    const groups = new Map<string, { num: number; den: number }>()
    for (const acc of cohortAccounts) {
      const key = groupKeyForAccount(acc, spec.groupBy)
      const bucket = groups.get(key) ?? { num: 0, den: 0 }
      bucket.den += 1
      const accTickets = mat.ticketsByAccountId.get(acc.account_id) ?? []
      const hasSsoTicket = accTickets.some((t) =>
        isSsoLoginTicket(t.subject, t.body, t.tags)
      )
      if (hasSsoTicket) bucket.num += 1
      groups.set(key, bucket)
    }
    for (const key of Array.from(groups.keys()).sort()) {
      const { num, den } = groups.get(key)!
      rows.push({
        group: key,
        numerator: num,
        denominator: den,
        rate: den > 0 ? round4(num / den) : null,
        wilson95: den > 0 ? wilsonInterval(num, den) : null,
      })
    }
    sampleRows = raw.supportTickets
      .filter((t) => t.account_id !== null && isSsoLoginTicket(t.subject, t.body, t.tags))
      .slice(0, 12)
      .map((t) => ({
        ticket_id: t.ticket_id,
        account_id: t.account_id,
        company_name: t.company_name,
        created_at: t.created_at,
        subject: t.subject,
        untrusted_body_excerpt: t.body.slice(0, 140),
      }))
  } else if (spec.metric === "count") {
    if (spec.dataset === "accounts") {
      // Counts accounts matching filters, respecting excludeInternal unless caller sets excludeInternal=false
      const allInCohort = mat.accounts.filter((acc) => {
        if (spec.assumptions.excludeInternal && acc.is_internal) return false
        const d = acc.signup_at.slice(0, 10)
        if (d < spec.cohort.from || d > spec.cohort.to) return false
        return matchesAccountFilters(acc, spec.filters)
      })
      const groups = new Map<string, number>()
      for (const acc of allInCohort) {
        const key = groupKeyForAccount(acc, spec.groupBy)
        groups.set(key, (groups.get(key) ?? 0) + 1)
      }
      for (const key of Array.from(groups.keys()).sort()) {
        const num = groups.get(key)!
        rows.push({
          group: key,
          numerator: num,
          denominator: allInCohort.length,
          rate: allInCohort.length > 0 ? round4(num / allInCohort.length) : null,
          wilson95:
            allInCohort.length > 0 ? wilsonInterval(num, allInCohort.length) : null,
        })
      }
    } else if (spec.dataset === "support_tickets") {
      const inRange = raw.supportTickets.filter((t) => {
        const d = t.created_at.slice(0, 10)
        return d >= spec.cohort.from && d <= spec.cohort.to
      })
      const unlinked = inRange.filter((t) => t.account_id === null).length
      rows.push({
        group: "linked_tickets",
        numerator: inRange.length - unlinked,
        denominator: inRange.length,
        rate: inRange.length > 0 ? round4((inRange.length - unlinked) / inRange.length) : null,
        wilson95: null,
      })
      rows.push({
        group: "unlinked_null_account_id",
        numerator: unlinked,
        denominator: inRange.length,
        rate: inRange.length > 0 ? round4(unlinked / inRange.length) : null,
        wilson95: null,
      })
      sampleRows = inRange
        .filter((t) => t.account_id === null)
        .slice(0, 10)
        .map((t) => ({
          ticket_id: t.ticket_id,
          account_id: t.account_id,
          company_name: t.company_name,
          created_at: t.created_at,
          subject: t.subject,
        }))
    } else if (spec.dataset === "deployments") {
      for (const d of raw.deployments) {
        rows.push({
          group: `${d.version} (${d.ts.slice(0, 10)})`,
          numerator: 1,
          denominator: raw.deployments.length,
          rate: null,
          wilson95: null,
          detail: `${d.service}: ${d.notes}`,
        })
      }
    } else if (spec.dataset === "flag_changes") {
      for (const f of raw.flagChanges) {
        rows.push({
          group: `${f.flag} @ ${f.rollout_pct}% (${f.ts.slice(0, 10)})`,
          numerator: f.rollout_pct,
          denominator: 100,
          rate: round4(f.rollout_pct / 100),
          wilson95: null,
          detail: `${f.targeting} — ${f.notes}`,
        })
      }
    } else if (spec.dataset === "events") {
      const signupEvents = mat.events.filter((e) => {
        if (e.name !== "signup_completed") return false
        const acc = mat.accountById.get(e.account_id)
        if (!acc) return false
        if (spec.assumptions.excludeInternal && acc.is_internal) return false
        const d = e.ts.slice(0, 10)
        return d >= spec.cohort.from && d <= spec.cohort.to
      })
      const distinctAccounts = new Set(signupEvents.map((e) => e.account_id)).size
      rows.push({
        group: "raw_signup_events",
        numerator: signupEvents.length,
        denominator: Math.max(distinctAccounts, 1),
        rate: distinctAccounts > 0 ? round4(signupEvents.length / distinctAccounts) : null,
        wilson95: null,
        detail: `${signupEvents.length} signup_completed events across ${distinctAccounts} distinct accounts`,
      })
    }
  }

  let comparison: Observation["comparison"] = null
  if (
    rows.length === 2 &&
    spec.groupBy === "flag_exposed" &&
    rows[0] &&
    rows[1]
  ) {
    const unexp = rows.find((r) => r.group === "unexposed") ?? rows[0]
    const exp = rows.find((r) => r.group === "exposed") ?? rows[1]
    if (unexp.denominator > 0 && exp.denominator > 0) {
      comparison = {
        labelA: "unexposed",
        labelB: "exposed",
        numeratorA: unexp.numerator,
        denominatorA: unexp.denominator,
        rateA: round4(unexp.numerator / unexp.denominator),
        numeratorB: exp.numerator,
        denominatorB: exp.denominator,
        rateB: round4(exp.numerator / exp.denominator),
        diffPp: round2(
          (exp.numerator / exp.denominator - unexp.numerator / unexp.denominator) *
            100
        ),
        newcombe95: newcombeDiffIntervalPp(
          unexp.numerator,
          unexp.denominator,
          exp.numerator,
          exp.denominator
        ),
      }
    }
  }

  let mixAdjusted: Observation["mixAdjusted"] = null
  if (
    spec.assumptions.mixAdjust &&
    spec.baselineCohort !== null &&
    spec.metric === "onboarding_completion"
  ) {
    if (spec.assumptions.dedupSignups) {
      const preAccounts = selectCohortAccounts(
        spec.baselineCohort.from,
        spec.baselineCohort.to
      )
      mixAdjusted = computeMixAdjustedComparison(
        preAccounts,
        cohortAccounts,
        (acc) =>
          withinWindow(acc, "onboarding_completed", spec.assumptions.windowDays)
      )
    } else {
      const collectRawCohort = (from: string, to: string) => {
        const counts = new Map<string, number>()
        const accs: MaterializedAccount[] = []
        for (const evt of mat.events) {
          if (evt.name !== "signup_completed") continue
          const acc = mat.accountById.get(evt.account_id)
          if (!acc) continue
          if (spec.assumptions.excludeInternal && acc.is_internal) continue
          const d = evt.ts.slice(0, 10)
          if (d < from || d > to) continue
          if (!matchesAccountFilters(acc, spec.filters)) continue
          const prev = counts.get(acc.account_id) ?? 0
          if (prev === 0) accs.push(acc)
          counts.set(acc.account_id, prev + 1)
        }
        return { accs, counts }
      }
      const preRaw = collectRawCohort(
        spec.baselineCohort.from,
        spec.baselineCohort.to
      )
      const postRaw = collectRawCohort(spec.cohort.from, spec.cohort.to)
      mixAdjusted = computeMixAdjustedComparison(
        preRaw.accs,
        postRaw.accs,
        (acc) =>
          withinWindow(acc, "onboarding_completed", spec.assumptions.windowDays),
        {
          preDenomFn: (acc) => preRaw.counts.get(acc.account_id) ?? 1,
          postDenomFn: (acc) => postRaw.counts.get(acc.account_id) ?? 1,
        }
      )
    }
  }

  return {
    ...baseObs,
    rows,
    comparison,
    mixAdjusted,
    status: hasStale ? "stale" : "ok",
    unavailableReason: null,
    freshnessNote,
    sampleRows,
  }
}
