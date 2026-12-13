import {
  InvestigationRecordSchema,
  type AgentUsage,
  type Contradiction,
  type Decision,
  type InvestigationRecord,
  type InvestigationRequest,
  type Recommendation,
  type Relation,
} from "@/domain/schemas"
import { verifyClaimsDeterministically } from "@/verify/claims"
import type { SynthesisOutput } from "./roles"
import type { InvestigationRunState } from "./tools"
import type { TraceCollector } from "./trace"

export interface AssembleOptions {
  runId: string
  request: InvestigationRequest
  system: "orchestrated" | "baseline" | "deterministic-fixture"
  executionMode: "recorded-model" | "live-model" | "deterministic-fixture"
  defaultModel: string
  reasoningEffort: string
  roleModels: Record<string, string>
  state: InvestigationRunState
  trace: TraceCollector
  synthesis: SynthesisOutput | null
  runStatus: "completed" | "limit_reached" | "cancelled" | "failed"
  startedAtIso: string
  completedAtIso: string
  durationMs: number
  totalToolCalls: number
  totalUsage: AgentUsage
}

export function buildFallbackSynthesis(
  state: InvestigationRunState,
  reason: string
): SynthesisOutput {
  const firstObsId = state.observations[0]?.id ?? "obs-none"
  const categories =
    state.hypotheses.length > 0
      ? state.hypotheses
      : [
          {
            id: "hyp-1",
            category: "release_regression" as const,
            title: "Release v4.18.0 SSO regression",
            statement: "Incomplete investigation before verification.",
          },
        ]

  return {
    executiveSummary: `Investigation ended with status "${reason}" before complete evidence synthesis. Available observations are preserved with insufficient_evidence qualification.`,
    claims: categories.slice(0, 4).map((h, idx) => ({
      id: `claim-${idx + 1}`,
      hypothesisCategory: h.category,
      hypothesisId: h.id,
      text: `Insufficient completed observations to resolve ${h.title} (${reason}).`,
      isQuasiExperimental: false,
      evidenceIds: state.observations.length > 0 ? [firstObsId] : ["obs-missing"],
    })),
    contradictions: [],
    recommendations: [
      {
        title: "Withhold operational changes pending complete evidence",
        summary: `Do not roll back or alter production configuration until the interrupted investigation (${reason}) is rerun with full tool coverage.`,
        requiresClaimIds: ["claim-1"],
        nextSteps: [
          "Review trace errors or budget limits.",
          "Re-run investigation with sufficient tool budget and healthy telemetry sources.",
        ],
        unresolvedQuestions: [
          `Investigation terminated early (${reason}).`,
        ],
      },
    ],
    decision: {
      title: "Hold operational action",
      prompt: `Confirm holding changes until a complete verified run replaces this ${reason} run.`,
      actionLabel: "Confirm hold",
    },
    unresolvedQuestions: [
      `Run ended early (${reason}); full verification could not complete.`,
    ],
  }
}

export function assembleInvestigationRecord(
  opts: AssembleOptions
): InvestigationRecord {
  const synthesis =
    opts.synthesis ?? buildFallbackSynthesis(opts.state, opts.runStatus)

  const hypByCat = new Map(
    opts.state.hypotheses.map((h) => [h.category, h.id])
  )
  const existingObsIds = new Set(opts.state.observations.map((o) => o.id))

  const seqNow = opts.trace.nextSeq()
  const rawClaims = synthesis.claims.map((c, idx) => ({
    id: c.id || `claim-${idx + 1}`,
    hypothesisId: c.hypothesisId ?? hypByCat.get(c.hypothesisCategory) ?? null,
    category: c.hypothesisCategory,
    text: c.text,
    isQuasiExperimental: c.isQuasiExperimental,
    evidenceIds: c.evidenceIds,
    introducedAtSeq: seqNow,
  }))

  const rawRecs: Recommendation[] = synthesis.recommendations.map((r, idx) => ({
    id: `rec-${idx + 1}`,
    title: r.title,
    summary: r.summary,
    strength: "proceed_with_caution",
    requiresClaims: r.requiresClaimIds,
    nextSteps: r.nextSteps,
    unresolvedQuestions: r.unresolvedQuestions,
    introducedAtSeq: seqNow + 1,
  }))

  const verified = verifyClaimsDeterministically({
    rawClaims,
    observations: opts.state.observations,
    recommendations: rawRecs,
    pack: opts.state.pack,
  })

  // If the run hit limit_reached, cancelled, or failed, downgrade any unsupported/incomplete posture
  if (opts.runStatus !== "completed") {
    for (const rec of verified.recommendations) {
      if (rec.strength === "proceed") {
        rec.strength = "proceed_with_caution"
      }
    }
  }

  opts.trace.emit({
    kind: "verification",
    agent: "deterministic_verifier",
    model: "deterministic",
    payload: {
      passed: verified.summary.passed,
      checkedClaims: verified.summary.checkedClaims,
      flaggedCausalClaims: verified.summary.flaggedCausalClaims,
      injectionAdopted: verified.summary.injectionAdopted,
      claimStatuses: verified.claims.map((c) => ({
        id: c.id,
        category: c.category,
        status: c.status,
      })),
      recommendationStrengths: verified.recommendations.map((r) => ({
        id: r.id,
        strength: r.strength,
      })),
    },
  })

  if (opts.runStatus === "completed") {
    opts.trace.emit({
      kind: "run_completed",
      agent: opts.system === "baseline" ? "baseline_investigator" : "orchestrator",
      model: opts.defaultModel,
      payload: {
        status: opts.runStatus,
        claims: verified.claims.length,
        observations: opts.state.observations.length,
      },
      usage: opts.totalUsage,
    })
  }

  // Ensure every claim category has a visible hypothesis node for comparison
  const hypotheses = [...opts.state.hypotheses]
  for (const claim of verified.claims) {
    let hyp = hypotheses.find(
      (h) => h.id === claim.hypothesisId || h.category === claim.category
    )
    if (!hyp) {
      hyp = {
        id: `hyp-auto-${hypotheses.length + 1}`,
        kind: "model_hypothesis",
        category: claim.category,
        title: claim.category.replaceAll("_", " "),
        statement: claim.text,
        authorAgent: opts.system === "baseline" ? "baseline_investigator" : "synthesis",
        falsifiableTestIds: [],
        status: claim.status,
        introducedAtSeq: Math.max(1, claim.introducedAtSeq - 1),
      }
      hypotheses.push(hyp)
      claim.hypothesisId = hyp.id
    } else {
      hyp.status = claim.status
      claim.hypothesisId = hyp.id
    }
  }

  const contradictions: Contradiction[] = synthesis.contradictions
    .map((c, idx) => {
      const targetClaim = verified.claims.find(
        (cl) => cl.category === c.targetCategory
      )
      return {
        id: `contra-${idx + 1}`,
        title: c.title,
        detail: c.detail,
        claimId: targetClaim?.id ?? null,
        observationIds: c.observationIds.filter((id) => existingObsIds.has(id)),
        introducedAtSeq: seqNow,
      }
    })
    .filter((c) => c.observationIds.length > 0)

  const decisions: Decision[] = [
    {
      id: "dec-1",
      title: synthesis.decision.title,
      prompt: synthesis.decision.prompt,
      actionLabel: synthesis.decision.actionLabel,
      requiresHumanApproval: true,
      recommendationId: verified.recommendations[0]?.id ?? "rec-1",
      approvalState: "pending",
      introducedAtSeq: seqNow + 2,
    },
  ]

  const relations: Relation[] = []
  let relIdx = 1
  for (const h of hypotheses) {
    for (const tid of h.falsifiableTestIds) {
      const testNodeId = `test-${tid.toLowerCase()}`
      if (opts.state.tests.some((t) => t.id === testNodeId)) {
        relations.push({
          id: `rel-${relIdx++}`,
          from: h.id,
          to: testNodeId,
          type: "depends_on",
          label: "tested by",
          introducedAtSeq: Math.max(h.introducedAtSeq, 1),
        })
      }
    }
  }

  const unresolved = Array.from(
    new Set([
      ...synthesis.unresolvedQuestions,
      ...opts.state.toolErrors.map(
        (e) => `Tool failure observed (${e.tool}): ${e.message}`
      ),
      ...(opts.state.pack.sources.support_tickets.isStale
        ? [opts.state.pack.sources.support_tickets.freshnessNote]
        : []),
    ])
  )

  return InvestigationRecordSchema.parse({
    id: opts.runId,
    request: opts.request,
    packSha256: opts.state.pack.packSha256,
    sources: opts.state.pack.sources,
    questionNode: {
      id: "q-1",
      title: "Why did Kestrel onboarding completion fall?",
      question: opts.request.question,
      introducedAtSeq: 0,
    },
    hypotheses,
    tests: opts.state.tests,
    observations: opts.state.observations,
    claims: verified.claims,
    contradictions,
    recommendations: verified.recommendations,
    decisions,
    relations,
    injectionFlags: verified.injectionFlags,
    unresolvedQuestions: unresolved,
    trace: {
      runId: opts.runId,
      system: opts.system,
      executionMode: opts.executionMode,
      modelConfig: {
        defaultModel: opts.defaultModel,
        reasoningEffort: opts.reasoningEffort,
        roleModels: opts.roleModels,
      },
      startedAt: opts.startedAtIso,
      completedAt: opts.completedAtIso,
      durationMs: opts.durationMs,
      status: opts.runStatus,
      totalToolCalls: opts.totalToolCalls,
      totalUsage: opts.totalUsage,
      events: opts.trace.events,
    },
    verificationSummary: verified.summary,
  })
}
