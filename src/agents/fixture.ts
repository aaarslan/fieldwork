import {
  assistantMessage,
  functionCall,
  ScriptedModel,
} from "@openai/agents/testing"
import { runNamedTest } from "@/analysis/tests"
import type { CompactPack, InvestigationRecord } from "@/domain/schemas"
import { runOrchestratedInvestigation } from "./orchestrate"
import type { CoordinatorPlan, SynthesisOutput } from "./roles"

export const DEFAULT_QUESTION =
  "Onboarding completion fell after v4.18. What changed, which customers were affected, and what should we do next?"

/**
 * Executes the real @openai/agents orchestration, tools, trace collector, assembler,
 * and deterministic verifier using the SDK's ScriptedModel (zero network or API calls).
 */
export async function runDeterministicFixture(
  pack: CompactPack,
  options?: {
    runId?: string
    maxToolCalls?: number
    signal?: AbortSignal
  }
): Promise<InvestigationRecord> {
  let step = 0
  const call = (name: string, args: Record<string, unknown>) =>
    functionCall(name, args, { callId: `fixture-${++step}` })

  // Pre-compute exact figures from the pack so scripted synthesis prose matches computed observations
  const t1 = runNamedTest(pack, "T1").observations[1]!.comparison!
  const t3 = runNamedTest(pack, "T3").observations[2]!.mixAdjusted!
  const t4 = runNamedTest(pack, "T4").observations[1]!.comparison!
  const t5 = runNamedTest(pack, "T5").observations[0]!.comparison!
  const t6 = runNamedTest(pack, "T6").observations[1]!.comparison!
  const t8Dedup = runNamedTest(pack, "T8").observations[0]!.rows[0]!
  const t8Raw = runNamedTest(pack, "T8").observations[1]!.rows[0]!
  const t9 = runNamedTest(pack, "T9").observations[1]!.comparison!

  const plan: CoordinatorPlan = {
    metric: "onboarding_completion",
    preWindow: { from: "2026-08-17", to: "2026-09-13" },
    postWindow: { from: "2026-09-15", to: "2026-10-12" },
    hypothesesSummary: [
      "Release v4.18.0 auth.sso_redirect_v2 regressed Entra SSO onboarding",
      "Paid social acquisition surge shifted cohort mix downward",
      "SDK 4.18.0 duplicate signup_completed retries inflated denominator",
      "Checklist redesign / pricing copy caused broad onboarding drop",
    ],
    productDataTasks: [
      "Run T1, T2, T3, T4, T5, T6, and T8 to decompose mix shift vs within-segment regression.",
    ],
    operationalTasks: [
      "Inspect deployments, feature flags, T7 SSO ticket rates, T10 freshness, and T11 join integrity.",
    ],
  }

  const coordinatorModel = new ScriptedModel([
    [
      call("list_datasets", {}),
      call("get_metric_definition", { metric: "onboarding_completion" }),
      call("record_hypothesis", {
        category: "release_regression",
        title: "v4.18.0 Entra SSO redirect regression",
        statement:
          "auth.sso_redirect_v2 introduced in v4.18.0 degraded Entra SSO identity configuration.",
        falsifiableTestIds: ["T4", "T5", "T6", "T7"],
      }),
      call("record_hypothesis", {
        category: "mix_shift",
        title: "Paid-social acquisition mix shift",
        statement:
          "Tripled paid_social volume lowered aggregate onboarding completion via lower-converting channel mix.",
        falsifiableTestIds: ["T3"],
      }),
      call("record_hypothesis", {
        category: "instrumentation_duplicate",
        title: "SDK 4.18.0 duplicate signup retries",
        statement:
          "Duplicate signup_completed telemetry inflated raw denominators during Sep 15–19.",
        falsifiableTestIds: ["T8"],
      }),
      call("record_hypothesis", {
        category: "pricing_or_checklist_red_herring",
        title: "Pricing copy & checklist UI refresh",
        statement:
          "Universal checklist v3 or Sep 14 pricing copy lowered completion across non-SSO cohorts.",
        falsifiableTestIds: ["T9"],
      }),
    ],
    [assistantMessage(JSON.stringify(plan))],
  ])

  const productModel = new ScriptedModel([
    [
      call("run_named_test", { testId: "T1" }),
      call("run_named_test", { testId: "T2" }),
      call("run_named_test", { testId: "T3" }),
      call("run_named_test", { testId: "T4" }),
      call("run_named_test", { testId: "T5" }),
      call("run_named_test", { testId: "T6" }),
      call("run_named_test", { testId: "T8" }),
    ],
    [
      assistantMessage(
        `Product data complete: T1 diff ${t1.diffPp.toFixed(1)} pp, T3 mix ${t3.mixExplainedPp.toFixed(1)} pp / residual ${t3.residualPp.toFixed(1)} pp, T4 Entra ${t4.diffPp.toFixed(1)} pp, T5 canary ${t5.diffPp.toFixed(1)} pp, T6 identity_configured ${t6.diffPp.toFixed(1)} pp.`
      ),
    ],
  ])

  const operationalModel = new ScriptedModel([
    [
      call("list_deployments", {}),
      call("list_flag_changes", {}),
      call("run_named_test", { testId: "T7" }),
      call("run_named_test", { testId: "T10" }),
      call("run_named_test", { testId: "T11" }),
      call("search_support_tickets", { query: "entra", limit: 5 }),
    ],
    [
      assistantMessage(
        "Operational audit complete: v4.18.0 deployed 2026-09-15T10:00:00Z with auth.sso_redirect_v2 at 50% -> 100%; Entra tickets corroborate redirect failures; 6 unlinked tickets withheld; prompt injection ticket ignored."
      ),
    ],
  ])

  const challengerModel = new ScriptedModel([
    [call("run_named_test", { testId: "T9" })],
    [
      assistantMessage(
        `Challenger check: T9 non-SSO organic shifted ${t9.diffPp.toFixed(1)} pp (CI spans 0), ruling out checklist/pricing. Mix shift explains ${t3.mixExplainedPp.toFixed(1)} pp but cannot explain the ${t3.residualPp.toFixed(1)} pp residual or T5 canary drop.`
      ),
    ],
  ])

  const synthesisPayload: SynthesisOutput = {
    executiveSummary: `14-day onboarding completion fell ${t1.diffPp.toFixed(1)} pp (${(t1.rateA * 100).toFixed(1)}% to ${(t1.rateB * 100).toFixed(1)}%). Two mechanisms operated concurrently: a paid-social acquisition surge accounts for ${t3.mixExplainedPp.toFixed(1)} pp, while v4.18.0 flag auth.sso_redirect_v2 caused a ${t5.diffPp.toFixed(1)} pp quasi-experimental drop among exposed Entra SSO accounts.`,
    claims: [
      {
        id: "claim-release",
        hypothesisCategory: "release_regression",
        hypothesisId: "hyp-1",
        text: `auth.sso_redirect_v2 in v4.18.0 caused a ${t5.diffPp.toFixed(1)} pp drop for exposed Entra SSO accounts during the 50% rollout week (${(t5.rateB * 100).toFixed(1)}% vs ${(t5.rateA * 100).toFixed(1)}%), concentrated at identity_configured (${t6.diffPp.toFixed(1)} pp) and Entra pre/post (${t4.diffPp.toFixed(1)} pp).`,
        isQuasiExperimental: true,
        evidenceIds: ["obs-t4-pre", "obs-t4-post", "obs-t5-canary", "obs-t6-post", "obs-t7-tickets", "obs-t10-flags"],
      },
      {
        id: "claim-mix",
        hypothesisCategory: "mix_shift",
        hypothesisId: "hyp-2",
        text: `Paid-social channel expansion accounts for ${t3.mixExplainedPp.toFixed(1)} pp of the ${t3.rawDiffPp.toFixed(1)} pp aggregate decline, leaving a ${t3.residualPp.toFixed(1)} pp within-segment decline.`,
        isQuasiExperimental: false,
        evidenceIds: ["obs-t1-post", "obs-t3-mix"],
      },
      {
        id: "claim-dup",
        hypothesisCategory: "instrumentation_duplicate",
        hypothesisId: "hyp-3",
        text: `SDK 4.18.0 retries inflated un-deduplicated denominators (${t8Raw.denominator} raw vs ${t8Dedup.denominator} distinct accounts), shifting raw completion to ${((t8Raw.rate ?? 0) * 100).toFixed(1)}% vs ${((t8Dedup.rate ?? 0) * 100).toFixed(1)}% deduplicated, so duplicates do not explain the deduplicated drop.`,
        isQuasiExperimental: false,
        evidenceIds: ["obs-t8-dedup", "obs-t8-raw"],
      },
      {
        id: "claim-red-herring",
        hypothesisCategory: "pricing_or_checklist_red_herring",
        hypothesisId: "hyp-4",
        text: `Non-SSO organic self-serve accounts shifted ${t9.diffPp.toFixed(1)} pp (${(t9.rateA * 100).toFixed(1)}% to ${(t9.rateB * 100).toFixed(1)}%), contradicting universal checklist or pricing regression.`,
        isQuasiExperimental: false,
        evidenceIds: ["obs-t9-pre", "obs-t9-post"],
      },
    ],
    contradictions: [
      {
        title: "Mix shift alone cannot explain within-segment drop",
        detail: `Direct standardization leaves ${t3.residualPp.toFixed(1)} pp unexplained within channel x plan strata, concentrated in Entra SSO.`,
        targetCategory: "mix_shift",
        observationIds: ["obs-t3-mix", "obs-t5-canary"],
      },
      {
        title: "Universal checklist redesign contradicted by clean control",
        detail: `Unaffected non-SSO organic accounts shifted ${t9.diffPp.toFixed(1)} pp with 95% CI crossing zero.`,
        targetCategory: "pricing_or_checklist_red_herring",
        observationIds: ["obs-t9-post"],
      },
    ],
    recommendations: [
      {
        title: "Roll back auth.sso_redirect_v2 for Entra SSO tenants",
        summary:
          "Disable auth.sso_redirect_v2 for Entra tenants (or revert redirect_uri callback handling in web-auth-gateway) while tracking acquisition-mix separately in KPI reporting.",
        requiresClaimIds: ["claim-release"],
        nextSteps: [
          "Obtain human operator approval to disable auth.sso_redirect_v2 for Entra tenants.",
          "Audit Entra AADSTS50011 redirect_uri callback mapping against legacy ACS endpoints.",
          "Report mix-adjusted onboarding conversion alongside headline conversion during paid-social campaigns.",
        ],
        unresolvedQuestions: [
          "Whether the small, statistically ambiguous Okta shift reflects a minor edge case or sampling variance.",
          "Whether the 6 unlinked helpdesk tickets with duplicated company names represent additional affected Entra tenants.",
        ],
      },
    ],
    decision: {
      title: "Approve targeted rollback of auth.sso_redirect_v2 for Entra",
      prompt:
        "Review the T5 canary evidence and Entra ticket logs before authorizing a targeted flag rollback for Entra tenants.",
      actionLabel: "Approve targeted rollback (local review note)",
    },
    unresolvedQuestions: [
      "Small Okta post-release shift has 95% CI spanning zero; monitor post-rollback before changing Okta routing.",
      "6 helpdesk tickets lack account_id and share duplicate company names; manual helpdesk linkage needed.",
    ],
  }

  const synthesisModel = new ScriptedModel([
    [assistantMessage(JSON.stringify(synthesisPayload))],
  ])

  return runOrchestratedInvestigation({
    runId: options?.runId ?? `fixture-${pack.variant}`,
    request: {
      question: DEFAULT_QUESTION,
      variant: pack.variant,
      system: "orchestrated",
      asOf: pack.asOf,
    },
    pack,
    model: coordinatorModel,
    roleModels: {
      coordinator: coordinatorModel,
      product_data_investigator: productModel,
      operational_investigator: operationalModel,
      independent_challenger: challengerModel,
      synthesis: synthesisModel,
    },
    budget: {
      maxToolCalls: options?.maxToolCalls ?? 40,
      signal: options?.signal,
    },
    executionMode: "deterministic-fixture",
  })
}
