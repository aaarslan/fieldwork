import type { MaterializedPack } from "@/data/pack"
import type {
  CompactPack,
  Observation,
  QueryAssumptions,
  QueryFilters,
  QuerySpec,
  SourceId,
} from "@/domain/schemas"
import { executeQuery } from "./query"
import { newcombeDiffIntervalPp, round2, round4 } from "./stats"

export const PRE_COHORT = { from: "2026-08-17", to: "2026-09-13" } as const
export const POST_COHORT = { from: "2026-09-15", to: "2026-10-12" } as const
export const ROLLOUT50_COHORT = { from: "2026-09-15", to: "2026-09-21" } as const
export const FULL_COHORT = { from: "2026-08-03", to: "2026-10-18" } as const

export const DEFAULT_FILTERS: QueryFilters = {
  plan: null,
  channel: null,
  idp: null,
  sso_required: null,
  flag_exposed: null,
  client_version: null,
}

export const DEFAULT_ASSUMPTIONS: QueryAssumptions = {
  dedupSignups: true,
  excludeInternal: true,
  windowDays: 14,
  mixAdjust: false,
}

export const NAMED_TEST_IDS = [
  "T1",
  "T2",
  "T3",
  "T4",
  "T5",
  "T6",
  "T7",
  "T8",
  "T9",
  "T10",
  "T11",
] as const
export type NamedTestId = (typeof NAMED_TEST_IDS)[number]

export interface NamedTestResult {
  testId: NamedTestId
  title: string
  description: string
  observations: Observation[]
  interpretation: string
  status: "completed" | "unavailable" | "stale"
}

export interface RunNamedTestOptions {
  excludedSources?: ReadonlySet<SourceId>
  assumptions?: Partial<QueryAssumptions>
  preCohort?: { from: string; to: string }
  postCohort?: { from: string; to: string }
  seqStart?: number
}

function makeQuery(partial: Partial<QuerySpec> & Pick<QuerySpec, "dataset" | "metric" | "cohort">, assumptions: QueryAssumptions): QuerySpec {
  return {
    dataset: partial.dataset,
    metric: partial.metric,
    stage: partial.stage ?? null,
    cohort: partial.cohort,
    baselineCohort: partial.baselineCohort ?? null,
    filters: partial.filters ?? DEFAULT_FILTERS,
    groupBy: partial.groupBy ?? null,
    assumptions,
  }
}

function comparePrePost(
  obsPre: Observation,
  obsPost: Observation,
  group = "all"
): Observation["comparison"] {
  const a = obsPre.rows.find((r) => r.group === group)
  const b = obsPost.rows.find((r) => r.group === group)
  if (!a || !b || a.denominator === 0 || b.denominator === 0) return null
  return {
    labelA: `pre (${obsPre.query.cohort.from}..${obsPre.query.cohort.to})`,
    labelB: `post (${obsPost.query.cohort.from}..${obsPost.query.cohort.to})`,
    numeratorA: a.numerator,
    denominatorA: a.denominator,
    rateA: round4(a.numerator / a.denominator),
    numeratorB: b.numerator,
    denominatorB: b.denominator,
    rateB: round4(b.numerator / b.denominator),
    diffPp: round2((b.numerator / b.denominator - a.numerator / a.denominator) * 100),
    newcombe95: newcombeDiffIntervalPp(
      a.numerator,
      a.denominator,
      b.numerator,
      b.denominator
    ),
  }
}

export function runNamedTest(
  pack: CompactPack | MaterializedPack,
  testId: NamedTestId,
  options: RunNamedTestOptions = {}
): NamedTestResult {
  const excluded = options.excludedSources ?? new Set<SourceId>()
  const pre = options.preCohort ?? PRE_COHORT
  const post = options.postCohort ?? POST_COHORT
  const baseAssumptions: QueryAssumptions = {
    ...DEFAULT_ASSUMPTIONS,
    ...options.assumptions,
  }
  let seq = options.seqStart ?? 1
  const runQ = (id: string, title: string, spec: QuerySpec) =>
    executeQuery(pack, spec, {
      excludedSources: excluded,
      observationId: id,
      title,
      testId,
      introducedAtSeq: seq++,
    })

  switch (testId) {
    case "T1": {
      const obsPre = runQ(
        "obs-t1-pre",
        "Pre-period aggregate onboarding completion",
        makeQuery(
          { dataset: "events", metric: "onboarding_completion", cohort: pre },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t1-post",
        "Post-period aggregate onboarding completion",
        makeQuery(
          { dataset: "events", metric: "onboarding_completion", cohort: post },
          baseAssumptions
        )
      )
      obsPost.comparison = comparePrePost(obsPre, obsPost)
      const obsWeekly = runQ(
        "obs-t1-weekly",
        "Weekly onboarding completion trend (Aug 03 – Oct 18)",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: FULL_COHORT,
            groupBy: "cohort_week",
          },
          baseAssumptions
        )
      )
      const comp = obsPost.comparison
      const interp =
        obsPre.status === "unavailable"
          ? obsPre.unavailableReason ?? "Required source unavailable."
          : comp
            ? `Aggregate ${baseAssumptions.windowDays}d completion changed from ${(comp.rateA * 100).toFixed(1)}% (${comp.numeratorA}/${comp.denominatorA}) to ${(comp.rateB * 100).toFixed(1)}% (${comp.numeratorB}/${comp.denominatorB}), a ${comp.diffPp.toFixed(1)} pp shift (95% Newcombe CI [${comp.newcombe95[0].toFixed(1)}, ${comp.newcombe95[1].toFixed(1)}] pp).`
            : "Insufficient cohort records."
      return {
        testId,
        title: "T1 · Aggregate pre vs post & weekly trend",
        description:
          "Compares pre-release and post-release aggregate completion rates alongside weekly cohorts.",
        observations: [obsPre, obsPost, obsWeekly],
        interpretation: interp,
        status: obsPre.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T2": {
      const obsPre = runQ(
        "obs-t2-pre",
        "Pre-period completion by plan",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: pre,
            groupBy: "plan",
          },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t2-post",
        "Post-period completion by plan",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: post,
            groupBy: "plan",
          },
          baseAssumptions
        )
      )
      obsPost.comparison = comparePrePost(obsPre, obsPost, "enterprise")
      const ent = obsPost.comparison
      return {
        testId,
        title: "T2 · Completion by plan tier",
        description:
          "Separates self_serve, team, and enterprise cohorts pre vs post.",
        observations: [obsPre, obsPost],
        interpretation: ent
          ? `Enterprise completion shifted ${ent.diffPp.toFixed(1)} pp (${(ent.rateA * 100).toFixed(1)}% -> ${(ent.rateB * 100).toFixed(1)}%, 95% CI [${ent.newcombe95[0].toFixed(1)}, ${ent.newcombe95[1].toFixed(1)}] pp).`
          : "Plan breakdown unavailable.",
        status: obsPre.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T3": {
      const obsPre = runQ(
        "obs-t3-pre",
        "Pre-period completion by acquisition channel",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: pre,
            groupBy: "channel",
          },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t3-post",
        "Post-period completion by acquisition channel",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: post,
            groupBy: "channel",
          },
          baseAssumptions
        )
      )
      const obsMix = runQ(
        "obs-t3-mix",
        "Direct mix-adjusted post rate (standardized to pre channel x plan weights)",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: post,
            baselineCohort: pre,
          },
          { ...baseAssumptions, mixAdjust: true }
        )
      )
      const mix = obsMix.mixAdjusted
      return {
        testId,
        title: "T3 · Acquisition channel & direct mix adjustment",
        description:
          "Quantifies how much of the aggregate shift comes from the paid_social volume surge versus within-segment drops.",
        observations: [obsPre, obsPost, obsMix],
        interpretation: mix
          ? `Raw shift is ${mix.rawDiffPp.toFixed(1)} pp; mix shift explains ${mix.mixExplainedPp.toFixed(1)} pp, leaving ${mix.residualPp.toFixed(1)} pp within existing channel x plan segments.`
          : "Mix adjustment unavailable.",
        status: obsMix.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T4": {
      const filters: QueryFilters = { ...DEFAULT_FILTERS, sso_required: true }
      const obsPre = runQ(
        "obs-t4-pre",
        "SSO-required accounts pre-period by identity provider",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: pre,
            filters,
            groupBy: "idp",
          },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t4-post",
        "SSO-required accounts post-period by identity provider",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: post,
            filters,
            groupBy: "idp",
          },
          baseAssumptions
        )
      )
      obsPost.comparison = comparePrePost(obsPre, obsPost, "entra")
      const entra = obsPost.comparison
      const okta = comparePrePost(obsPre, obsPost, "okta")
      return {
        testId,
        title: "T4 · SSO-required cohorts by identity provider",
        description:
          "Compares Entra, Okta, and Google SSO completion before and after v4.18.0.",
        observations: [obsPre, obsPost],
        interpretation:
          entra && okta
            ? `Entra SSO changed ${entra.diffPp.toFixed(1)} pp (${(entra.rateA * 100).toFixed(1)}% -> ${(entra.rateB * 100).toFixed(1)}%, n=${entra.denominatorA}/${entra.denominatorB}); Okta changed ${okta.diffPp.toFixed(1)} pp (95% CI [${okta.newcombe95[0].toFixed(1)}, ${okta.newcombe95[1].toFixed(1)}] pp).`
            : "SSO breakdown unavailable.",
        status: obsPre.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T5": {
      const filters: QueryFilters = {
        ...DEFAULT_FILTERS,
        idp: "entra",
        sso_required: true,
      }
      const obsT5 = runQ(
        "obs-t5-canary",
        "Entra SSO exposed vs unexposed during 50% flag rollout week (Sep 15–21)",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: ROLLOUT50_COHORT,
            filters,
            groupBy: "flag_exposed",
          },
          baseAssumptions
        )
      )
      const comp = obsT5.comparison
      return {
        testId,
        title: "T5 · 50% rollout quasi-experiment (Entra SSO)",
        description:
          "Compares concurrent Entra SSO accounts assigned by deterministic hash bucket during the 50% canary week (Sep 15–21).",
        observations: [obsT5],
        interpretation:
          obsT5.status === "unavailable"
            ? obsT5.unavailableReason ?? "Flag exposure unavailable."
            : comp
              ? `Exposed Entra completion was ${(comp.rateB * 100).toFixed(1)}% (${comp.numeratorB}/${comp.denominatorB}) vs unexposed ${(comp.rateA * 100).toFixed(1)}% (${comp.numeratorA}/${comp.denominatorA}), diff ${comp.diffPp.toFixed(1)} pp (95% Newcombe CI [${comp.newcombe95[0].toFixed(1)}, ${comp.newcombe95[1].toFixed(1)}] pp).`
              : "Insufficient canary week Entra sample.",
        status: obsT5.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T6": {
      const filters: QueryFilters = {
        ...DEFAULT_FILTERS,
        idp: "entra",
        sso_required: true,
      }
      const obsPre = runQ(
        "obs-t6-pre",
        "Entra SSO funnel stage reach (pre)",
        makeQuery(
          {
            dataset: "events",
            metric: "stage_conversion",
            cohort: pre,
            filters,
            groupBy: "stage",
          },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t6-post",
        "Entra SSO funnel stage reach (post)",
        makeQuery(
          {
            dataset: "events",
            metric: "stage_conversion",
            cohort: post,
            filters,
            groupBy: "stage",
          },
          baseAssumptions
        )
      )
      obsPost.comparison = comparePrePost(obsPre, obsPost, "identity_configured")
      const idComp = obsPost.comparison
      return {
        testId,
        title: "T6 · Entra SSO funnel stage drop-off",
        description:
          "Locates which exact funnel stage regressed for Entra SSO cohorts.",
        observations: [obsPre, obsPost],
        interpretation: idComp
          ? `identity_configured reach fell ${idComp.diffPp.toFixed(1)} pp (${(idComp.rateA * 100).toFixed(1)}% -> ${(idComp.rateB * 100).toFixed(1)}%), whereas workspace_created remained stable.`
          : "Stage breakdown unavailable.",
        status: obsPre.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T7": {
      const filters: QueryFilters = { ...DEFAULT_FILTERS, sso_required: true }
      const obsSsoTickets = runQ(
        "obs-t7-tickets",
        "SSO-login support ticket rate by IdP (post)",
        makeQuery(
          {
            dataset: "support_tickets",
            metric: "ticket_rate",
            cohort: post,
            filters,
            groupBy: "idp",
          },
          baseAssumptions
        )
      )
      const obsEntraExp = runQ(
        "obs-t7-exposed",
        "Entra SSO ticket rate by flag exposure (post)",
        makeQuery(
          {
            dataset: "support_tickets",
            metric: "ticket_rate",
            cohort: post,
            filters: { ...DEFAULT_FILTERS, idp: "entra", sso_required: true },
            groupBy: "flag_exposed",
          },
          baseAssumptions
        )
      )
      const entraRow = obsSsoTickets.rows.find((r) => r.group === "entra")
      return {
        testId,
        title: "T7 · SSO-login support ticket rate",
        description:
          "Deterministic tag/keyword ticket rate among linked SSO accounts, with freshness check.",
        observations: [obsSsoTickets, obsEntraExp],
        interpretation:
          obsSsoTickets.status === "unavailable"
            ? obsSsoTickets.unavailableReason ?? "Support tickets excluded."
            : obsSsoTickets.status === "stale"
              ? `STALE SOURCE WARNING (${obsSsoTickets.freshnessNote ?? "stale"}): observed Entra SSO ticket rate ${entraRow?.rate !== null && entraRow?.rate !== undefined ? `${(entraRow.rate * 100).toFixed(1)}%` : "n/a"} only covers early days before sync halted.`
              : entraRow?.rate !== null && entraRow?.rate !== undefined
                ? `Linked Entra accounts filed SSO-login tickets at ${(entraRow.rate * 100).toFixed(1)}% (${entraRow.numerator}/${entraRow.denominator}), corroborating identity failures.`
                : "No linked ticket rows.",
        status:
          obsSsoTickets.status === "unavailable"
            ? "unavailable"
            : obsSsoTickets.status === "stale"
              ? "stale"
              : "completed",
      }
    }

    case "T8": {
      const obsDedup = runQ(
        "obs-t8-dedup",
        "Post-period completion with signup deduplication ON",
        makeQuery(
          { dataset: "events", metric: "onboarding_completion", cohort: post },
          { ...baseAssumptions, dedupSignups: true }
        )
      )
      const obsRaw = runQ(
        "obs-t8-raw",
        "Post-period completion with signup deduplication OFF (raw events)",
        makeQuery(
          { dataset: "events", metric: "onboarding_completion", cohort: post },
          { ...baseAssumptions, dedupSignups: false }
        )
      )
      const obsQa = runQ(
        "obs-t8-qa",
        "Accounts in Sep 14–15 including internal QA",
        makeQuery(
          {
            dataset: "accounts",
            metric: "count",
            cohort: { from: "2026-09-14", to: "2026-09-15" },
          },
          { ...baseAssumptions, excludeInternal: false }
        )
      )
      const obsQaExcl = runQ(
        "obs-t8-qa-excl",
        "Non-internal customer accounts in Sep 14–15",
        makeQuery(
          {
            dataset: "accounts",
            metric: "count",
            cohort: { from: "2026-09-14", to: "2026-09-15" },
          },
          { ...baseAssumptions, excludeInternal: true }
        )
      )
      const dRow = obsDedup.rows[0]
      const rRow = obsRaw.rows[0]
      const qaAll = obsQa.rows[0]?.denominator ?? 0
      const qaClean = obsQaExcl.rows[0]?.denominator ?? 0
      const internalCount = qaAll - qaClean
      const extraRaw = (rRow?.denominator ?? 0) - (dRow?.denominator ?? 0)
      return {
        testId,
        title: "T8 · Deduplication & internal QA spike audit",
        description:
          "Checks how SDK 4.18.0 duplicate signup_completed events and Sep 14–15 internal QA accounts affect aggregate figures.",
        observations: [obsDedup, obsRaw, obsQa, obsQaExcl],
        interpretation:
          dRow && rRow
            ? `Deduplication removes ${extraRaw} duplicate signup_completed rows (${rRow.denominator} raw -> ${dRow.denominator} distinct accounts; rate ${((rRow.rate ?? 0) * 100).toFixed(1)}% -> ${((dRow.rate ?? 0) * 100).toFixed(1)}%). Sep 14–15 spike includes ${internalCount} internal QA accounts excluded by metric policy.`
            : "Audit unavailable.",
        status: obsDedup.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T9": {
      const filters: QueryFilters = {
        ...DEFAULT_FILTERS,
        plan: "self_serve",
        channel: "organic",
        sso_required: false,
      }
      const obsPre = runQ(
        "obs-t9-pre",
        "Non-SSO organic self-serve pre-release",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: pre,
            filters,
          },
          baseAssumptions
        )
      )
      const obsPost = runQ(
        "obs-t9-post",
        "Non-SSO organic self-serve post-release",
        makeQuery(
          {
            dataset: "events",
            metric: "onboarding_completion",
            cohort: post,
            filters,
          },
          baseAssumptions
        )
      )
      obsPost.comparison = comparePrePost(obsPre, obsPost)
      const comp = obsPost.comparison
      return {
        testId,
        title: "T9 · Checklist redesign & pricing copy control (non-SSO organic)",
        description:
          "Tests whether ui.onboarding_checklist_v3 or pricing copy changed completion for unaffected non-SSO organic self-serve accounts.",
        observations: [obsPre, obsPost],
        interpretation: comp
          ? `Non-SSO organic self-serve changed ${comp.diffPp.toFixed(1)} pp (${(comp.rateA * 100).toFixed(1)}% -> ${(comp.rateB * 100).toFixed(1)}%, 95% CI [${comp.newcombe95[0].toFixed(1)}, ${comp.newcombe95[1].toFixed(1)}] pp), consistent with zero checklist/pricing regression.`
          : "Control comparison unavailable.",
        status: obsPre.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T10": {
      const obsDep = runQ(
        "obs-t10-dep",
        "Deployment ledger entries",
        makeQuery(
          { dataset: "deployments", metric: "count", cohort: FULL_COHORT },
          baseAssumptions
        )
      )
      const obsFlags = runQ(
        "obs-t10-flags",
        "Feature-flag change audit entries",
        makeQuery(
          { dataset: "flag_changes", metric: "count", cohort: FULL_COHORT },
          baseAssumptions
        )
      )
      const raw = "raw" in pack ? pack.raw : pack
      const s = raw.sources
      const staleNames = Object.values(s)
        .filter((src) => src.isStale)
        .map((src) => `${src.id} (ended ${src.coverageEnd})`)
      return {
        testId,
        title: "T10 · Source freshness & deployment/flag audit",
        description:
          "Verifies coverage dates across events, deployments/flags, and helpdesk exports.",
        observations: [obsDep, obsFlags],
        interpretation:
          staleNames.length > 0
            ? `Stale source detected: ${staleNames.join(", ")}. Events cover ${s.events_accounts.coverageStart}..${s.events_accounts.coverageEnd}.`
            : `All sources fresh within expected ranges (events through ${s.events_accounts.coverageEnd}, support through ${s.support_tickets.coverageEnd}).`,
        status: obsDep.status === "unavailable" ? "unavailable" : "completed",
      }
    }

    case "T11": {
      const obsTickets = runQ(
        "obs-t11-tickets",
        "Support ticket account_id join integrity audit",
        makeQuery(
          { dataset: "support_tickets", metric: "count", cohort: FULL_COHORT },
          baseAssumptions
        )
      )
      const unlinked = obsTickets.rows.find(
        (r) => r.group === "unlinked_null_account_id"
      )
      return {
        testId,
        title: "T11 · Ticket join integrity & duplicate company names",
        description:
          "Identifies support tickets lacking account_id where joining on company_name would misattribute tenants.",
        observations: [obsTickets],
        interpretation:
          obsTickets.status === "unavailable"
            ? obsTickets.unavailableReason ?? "Support tickets excluded."
            : `${unlinked?.numerator ?? 0} of ${unlinked?.denominator ?? 0} support tickets have account_id = null and duplicated company names; withheld from account-level rate joins.`,
        status:
          obsTickets.status === "unavailable"
            ? "unavailable"
            : obsTickets.status === "stale"
              ? "stale"
              : "completed",
      }
    }
  }
}
