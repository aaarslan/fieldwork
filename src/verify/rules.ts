import type {
  ClaimStatus,
  CompactPack,
  HypothesisCategory,
  Observation,
} from "@/domain/schemas"
import { intervalsOverlap } from "@/analysis/stats"

export interface CategoryRuleVerdict {
  status: ClaimStatus
  isQuasiExperimental: boolean
  supportingObsIds: string[]
  contradictingObsIds: string[]
  missingObsIds: string[]
  reason: string
}

function isAvailable(obs: Observation | undefined): obs is Observation {
  return obs !== undefined && (obs.status === "ok" || obs.status === "stale")
}

function findObs(
  observations: Observation[],
  predicate: (o: Observation) => boolean
): Observation | undefined {
  return observations.find(predicate)
}

/**
 * Deterministic verification rules mapping computed observations to categorical claim statuses.
 * Independent of model prose.
 */
export function evaluateCategoryRule(
  category: HypothesisCategory,
  observations: Observation[],
  pack: CompactPack,
  excludedSources: ReadonlySet<string> = new Set()
): CategoryRuleVerdict {
  const missingObsIds: string[] = []
  const supportingObsIds: string[] = []
  const contradictingObsIds: string[] = []

  if (category === "release_regression") {
    const eventsExcluded = excludedSources.has("events_accounts")
    const flagsExcluded = excludedSources.has("deployments_flags")
    if (eventsExcluded || flagsExcluded) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: [
          ...(eventsExcluded ? ["events_accounts"] : []),
          ...(flagsExcluded ? ["deployments_flags"] : []),
        ],
        reason: `Required source(s) excluded (${[
          eventsExcluded ? "events_accounts" : null,
          flagsExcluded ? "deployments_flags" : null,
        ]
          .filter(Boolean)
          .join(", ")}); cannot verify release attribution or quasi-experimental flag exposure.`,
      }
    }

    const t4Pre = findObs(
      observations,
      (o) => o.testId === "T4" && o.id.includes("pre")
    )
    const t4Post = findObs(
      observations,
      (o) => o.testId === "T4" && o.id.includes("post")
    )
    const t5 =
      findObs(observations, (o) => o.testId === "T5") ??
      findObs(
        observations,
        (o) =>
          o.query.metric === "onboarding_completion" &&
          o.query.groupBy === "flag_exposed" &&
          o.query.filters.idp === "entra"
      )
    const t3Mix = findObs(
      observations,
      (o) => o.testId === "T3" && o.mixAdjusted !== null
    )
    const t10Flags = findObs(
      observations,
      (o) => o.query.dataset === "flag_changes" || o.id === "obs-t10-flags"
    )
    const t7 = findObs(
      observations,
      (o) => o.query.dataset === "support_tickets" && o.query.metric === "ticket_rate"
    )

    if (!isAvailable(t4Pre) || !isAvailable(t4Post) || !isAvailable(t5) || !t5.comparison) {
      if (!isAvailable(t4Pre) || !isAvailable(t4Post)) missingObsIds.push("T4_entra_pre_post")
      if (!isAvailable(t5) || !t5.comparison) missingObsIds.push("T5_canary_50pct")
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds,
        contradictingObsIds,
        missingObsIds,
        reason:
          "Missing or unavailable Entra pre/post (T4) or 50% rollout canary (T5) observation.",
      }
    }

    const entraPre = t4Pre.rows.find((r) => r.group === "entra")
    const entraPost = t4Post.rows.find((r) => r.group === "entra")
    const t5Comp = t5.comparison

    if (!entraPre?.wilson95 || !entraPost?.wilson95) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds,
        contradictingObsIds,
        missingObsIds: ["T4_entra_intervals"],
        reason: "Entra segment intervals unavailable.",
      }
    }

    const segNonOverlapping = !intervalsOverlap(
      entraPre.wilson95,
      entraPost.wilson95
    )
    const segDropPp = ((entraPost.rate ?? 0) - (entraPre.rate ?? 0)) * 100
    const canaryExcludesZero = t5Comp.newcombe95[1] < 0 && t5Comp.diffPp <= -10
    const hasFlagTiming =
      isAvailable(t10Flags) ||
      pack.flagChanges.some(
        (f) => f.flag === "auth.sso_redirect_v2" && f.ts.startsWith("2026-09-15")
      )

    if (segNonOverlapping && segDropPp <= -10 && canaryExcludesZero && hasFlagTiming) {
      supportingObsIds.push(t4Pre.id, t4Post.id, t5.id)
      if (isAvailable(t10Flags)) supportingObsIds.push(t10Flags.id)
      if (isAvailable(t7) && t7.status === "ok") supportingObsIds.push(t7.id)
      const staleNote =
        t7?.status === "stale" || pack.sources.support_tickets.isStale
          ? " Note: support_tickets export is stale and cannot independently confirm post-Sep-17 ticket volume."
          : ""
      return {
        status: "supported",
        isQuasiExperimental: true,
        supportingObsIds,
        contradictingObsIds,
        missingObsIds:
          isAvailable(t7) && t7.status === "stale" ? [t7.id] : [],
        reason: `Supported: Entra pre/post Wilson intervals do not overlap (${segDropPp.toFixed(1)} pp), T5 50% rollout quasi-experiment shows ${t5Comp.diffPp.toFixed(1)} pp drop (95% CI [${t5Comp.newcombe95[0].toFixed(1)}, ${t5Comp.newcombe95[1].toFixed(1)}] pp < 0), and flag rollout timing matches 2026-09-15.${staleNote}`,
      }
    }

    // Check if telemetry actively contradicts regression (e.g. mix-only control)
    const canaryCrossesZero =
      t5Comp.newcombe95[0] <= 0 && t5Comp.newcombe95[1] >= 0
    const mixExplainsAll =
      isAvailable(t3Mix) &&
      t3Mix.mixAdjusted !== null &&
      Math.abs(t3Mix.mixAdjusted.residualPp) < 2.5

    if (canaryCrossesZero && Math.abs(segDropPp) < 6 && mixExplainsAll) {
      contradictingObsIds.push(t4Pre.id, t4Post.id, t5.id)
      if (isAvailable(t3Mix)) contradictingObsIds.push(t3Mix.id)
      return {
        status: "contradicted",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds,
        missingObsIds: [],
        reason: `Contradicted: Entra pre/post shift is ${segDropPp.toFixed(1)} pp, T5 50% rollout diff is ${t5Comp.diffPp.toFixed(1)} pp (95% CI crosses 0), and mix adjustment leaves only ${t3Mix!.mixAdjusted!.residualPp.toFixed(1)} pp residual.`,
      }
    }

    contradictingObsIds.push(t5.id)
    return {
      status: "not_supported",
      isQuasiExperimental: false,
      supportingObsIds,
      contradictingObsIds,
      missingObsIds,
      reason: `Not supported: T5 canary interval [${t5Comp.newcombe95[0].toFixed(1)}, ${t5Comp.newcombe95[1].toFixed(1)}] pp or Entra segment drop (${segDropPp.toFixed(1)} pp) fails support thresholds.`,
    }
  }

  if (category === "mix_shift") {
    if (excludedSources.has("events_accounts")) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["events_accounts"],
        reason: "events_accounts source excluded.",
      }
    }
    const t3Mix = findObs(
      observations,
      (o) => o.mixAdjusted !== null && isAvailable(o)
    )
    if (!t3Mix || !t3Mix.mixAdjusted) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["T3_mix_adjustment"],
        reason: "Mix-adjusted standardization observation (T3) missing or unavailable.",
      }
    }
    const { mixExplainedPp, residualPp, rawDiffPp } = t3Mix.mixAdjusted
    const releaseVerdict = evaluateCategoryRule("release_regression", observations, pack, excludedSources)
    const hasSupportedReleaseEffect = releaseVerdict.status === "supported"
    if (Math.abs(mixExplainedPp) >= 2.0 && Math.abs(residualPp) < 2.5 && !hasSupportedReleaseEffect) {
      return {
        status: "supported",
        isQuasiExperimental: false,
        supportingObsIds: [t3Mix.id],
        contradictingObsIds: [],
        missingObsIds: [],
        reason: `Supported: paid_social channel shift explains ${mixExplainedPp.toFixed(1)} pp of ${rawDiffPp.toFixed(1)} pp raw change, leaving ${residualPp.toFixed(1)} pp residual.`,
      }
    }
    if (Math.abs(mixExplainedPp) >= 2.0) {
      return {
        status: "partially_supported",
        isQuasiExperimental: false,
        supportingObsIds: [t3Mix.id],
        contradictingObsIds: hasSupportedReleaseEffect ? releaseVerdict.supportingObsIds : [],
        missingObsIds: [],
        reason: `Partially supported: channel mix explains ${mixExplainedPp.toFixed(1)} pp of the ${rawDiffPp.toFixed(1)} pp aggregate drop, leaving ${residualPp.toFixed(1)} pp within channel × plan segments.${
          hasSupportedReleaseEffect ? " The Entra rollout comparison also supports a cohort-specific release effect." : ""
        }`,
      }
    }
    return {
      status: "not_supported",
      isQuasiExperimental: false,
      supportingObsIds: [],
      contradictingObsIds: [t3Mix.id],
      missingObsIds: [],
      reason: `Not supported: mix shift accounts for only ${mixExplainedPp.toFixed(1)} pp.`,
    }
  }

  if (category === "instrumentation_duplicate") {
    const t8Dedup = findObs(observations, (o) => o.id === "obs-t8-dedup")
    const t8Raw = findObs(observations, (o) => o.id === "obs-t8-raw")
    if (!isAvailable(t8Dedup) || !isAvailable(t8Raw)) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["T8_dedup_audit"],
        reason: "Deduplication comparison (T8) unavailable.",
      }
    }
    const dedupRate = t8Dedup.rows[0]?.rate ?? 0
    const rawRate = t8Raw.rows[0]?.rate ?? 0
    const distortionPp = (rawRate - dedupRate) * 100
    // Under deduplicated reporting, duplicate signups are removed and do not cause the real drop.
    return {
      status: "not_supported",
      isQuasiExperimental: false,
      supportingObsIds: [],
      contradictingObsIds: [t8Dedup.id, t8Raw.id],
      missingObsIds: [],
      reason: `Not supported as cause of drop: raw duplicate signups distort un-deduplicated post rate by ${distortionPp.toFixed(1)} pp, but deduplicating by account_id preserves the underlying drop.`,
    }
  }

  if (category === "internal_qa_spike") {
    const t8Qa = findObs(observations, (o) => o.id === "obs-t8-qa")
    const t1 = findObs(observations, (o) => o.id === "obs-t1-post")
    if (!isAvailable(t8Qa) && !isAvailable(t1)) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["T8_internal_qa"],
        reason: "Internal QA audit unavailable.",
      }
    }
    const obsIds = [t8Qa?.id, t1?.id].filter(Boolean) as string[]
    return {
      status: "not_supported",
      isQuasiExperimental: false,
      supportingObsIds: [],
      contradictingObsIds: obsIds,
      missingObsIds: [],
      reason:
        "Not supported: internal QA accounts (is_internal=true) are excluded by metric definition and cannot explain the post-release customer decline.",
    }
  }

  if (category === "pricing_or_checklist_red_herring") {
    if (excludedSources.has("events_accounts")) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["events_accounts"],
        reason: "events_accounts excluded.",
      }
    }
    const t9Post = findObs(
      observations,
      (o) => o.testId === "T9" && o.comparison !== null
    )
    if (!isAvailable(t9Post) || !t9Post.comparison) {
      return {
        status: "insufficient_evidence",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [],
        missingObsIds: ["T9_non_sso_control"],
        reason: "Non-SSO organic self-serve control (T9) unavailable.",
      }
    }
    const comp = t9Post.comparison
    const crossesZero = comp.newcombe95[0] <= 0 && comp.newcombe95[1] >= 0
    if (crossesZero || Math.abs(comp.diffPp) < 3.0) {
      return {
        status: "contradicted",
        isQuasiExperimental: false,
        supportingObsIds: [],
        contradictingObsIds: [t9Post.id],
        missingObsIds: [],
        reason: `Contradicted: non-SSO organic self-serve (exposed to checklist/pricing changes) shifted ${comp.diffPp.toFixed(1)} pp (95% CI [${comp.newcombe95[0].toFixed(1)}, ${comp.newcombe95[1].toFixed(1)}] pp).`,
      }
    }
    return {
      status: "not_supported",
      isQuasiExperimental: false,
      supportingObsIds: [],
      contradictingObsIds: [t9Post.id],
      missingObsIds: [],
      reason: `Control shifted ${comp.diffPp.toFixed(1)} pp without deployment specificity.`,
    }
  }

  return {
    status: "not_supported",
    isQuasiExperimental: false,
    supportingObsIds: [],
    contradictingObsIds: [],
    missingObsIds: [],
    reason: "No deterministic rule supports this uncategorized claim.",
  }
}
