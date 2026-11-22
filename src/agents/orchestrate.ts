import {
  Runner,
  setDefaultOpenAIKey,
  setTracingDisabled,
  type Model,
} from "@openai/agents"
import type {
  AgentEvent,
  AgentUsage,
  CompactPack,
  InvestigationRecord,
  InvestigationRequest,
} from "@/domain/schemas"
import { assembleInvestigationRecord } from "./assemble"
import {
  BudgetExceededError,
  CancelledRunError,
  RunBudgetController,
  type RunBudgetConfig,
} from "./budget"
import {
  createChallengerAgent,
  createCoordinatorAgent,
  createOperationalAgent,
  createProductDataAgent,
  createSynthesisAgent,
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  type CoordinatorPlan,
  type SynthesisOutput,
} from "./roles"
import {
  createInvestigationRunState,
  createInvestigationTools,
  type InvestigationRunState,
} from "./tools"
import { TraceCollector } from "./trace"

export interface RunInvestigationOptions {
  runId: string
  request: InvestigationRequest
  pack: CompactPack
  apiKey?: string
  model?: string | Model
  roleModels?: Partial<Record<string, string | Model>>
  reasoningEffort?: "low" | "medium" | "high"
  budget?: Partial<RunBudgetConfig>
  executionMode?: "recorded-model" | "live-model" | "deterministic-fixture"
  onEvent?: (event: AgentEvent) => void
}

function extractUsage(result: {
  state?: { _context?: { usage?: Partial<AgentUsage> } }
  rawResponses?: { usage?: Partial<AgentUsage> }[]
}): AgentUsage {
  const ctxUsage = result.state?._context?.usage
  if (ctxUsage && (ctxUsage.requests || ctxUsage.totalTokens)) {
    return {
      requests: ctxUsage.requests ?? 0,
      inputTokens: ctxUsage.inputTokens ?? 0,
      outputTokens: ctxUsage.outputTokens ?? 0,
      totalTokens: ctxUsage.totalTokens ?? 0,
    }
  }
  const agg: AgentUsage = {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  }
  for (const resp of result.rawResponses ?? []) {
    agg.requests += resp.usage?.requests ?? 1
    agg.inputTokens += resp.usage?.inputTokens ?? 0
    agg.outputTokens += resp.usage?.outputTokens ?? 0
    agg.totalTokens += resp.usage?.totalTokens ?? 0
  }
  return agg
}

function formatObservationsForSynthesis(state: InvestigationRunState): string {
  const obsLines = state.observations.map((o) => {
    const comp = o.comparison
      ? `comparison: ${o.comparison.labelA} ${(o.comparison.rateA * 100).toFixed(1)}% (${o.comparison.numeratorA}/${o.comparison.denominatorA}) vs ${o.comparison.labelB} ${(o.comparison.rateB * 100).toFixed(1)}% (${o.comparison.numeratorB}/${o.comparison.denominatorB}), diff ${o.comparison.diffPp.toFixed(1)} pp, Newcombe95 [${o.comparison.newcombe95[0].toFixed(1)}, ${o.comparison.newcombe95[1].toFixed(1)}] pp`
      : ""
    const mix = o.mixAdjusted
      ? `mixAdjusted: rawPre ${(o.mixAdjusted.rawPreRate * 100).toFixed(1)}%, rawPost ${(o.mixAdjusted.rawPostRate * 100).toFixed(1)}%, adjustedPost ${(o.mixAdjusted.adjustedPostRate * 100).toFixed(1)}%, rawDiff ${o.mixAdjusted.rawDiffPp.toFixed(1)} pp, mixExplained ${o.mixAdjusted.mixExplainedPp.toFixed(1)} pp, residual ${o.mixAdjusted.residualPp.toFixed(1)} pp`
      : ""
    const rowSummary = o.rows
      .slice(0, 8)
      .map(
        (r) =>
          `${r.group}: ${r.rate !== null ? `${(r.rate * 100).toFixed(1)}%` : "n/a"} (${r.numerator}/${r.denominator})`
      )
      .join("; ")
    return `- ${o.id} [${o.status}${o.testId ? `, ${o.testId}` : ""}]: ${o.title} | ${[comp, mix, rowSummary].filter(Boolean).join(" | ")}${o.freshnessNote ? ` | freshness: ${o.freshnessNote}` : ""}`
  })

  const hypLines = state.hypotheses.map(
    (h) => `- ${h.id} (${h.category}): ${h.title} — ${h.statement}`
  )

  const errLines =
    state.toolErrors.length > 0
      ? `\nTool errors encountered:\n${state.toolErrors.map((e) => `- ${e.tool}: ${e.message}`).join("\n")}`
      : ""

  return `Recorded hypotheses:\n${hypLines.join("\n")}\n\nComputed observations (ONLY cite these obs-* IDs and numbers):\n${obsLines.join("\n")}${errLines}`
}

export async function runOrchestratedInvestigation(
  opts: RunInvestigationOptions
): Promise<InvestigationRecord> {
  // Never export synthetic records or operator queries to external OpenAI tracing
  setTracingDisabled(true)
  if (opts.apiKey) {
    setDefaultOpenAIKey(opts.apiKey)
  }

  const startedAtMs = Date.now()
  const startedAtIso = new Date(startedAtMs).toISOString()
  const defaultModel = opts.model ?? DEFAULT_MODEL
  const defaultModelLabel =
    typeof defaultModel === "string" ? defaultModel : "scripted-model"
  const effort = opts.reasoningEffort ?? DEFAULT_REASONING_EFFORT

  const roleModelFor = (role: string): string | Model =>
    opts.roleModels?.[role] ?? defaultModel
  const roleLabelFor = (role: string): string => {
    const m = roleModelFor(role)
    return typeof m === "string" ? m : "scripted-model"
  }

  const state = createInvestigationRunState(opts.pack)
  const budget = new RunBudgetController(opts.budget, startedAtMs)
  const trace = new TraceCollector(opts.runId, {
    startedAtMs,
    onEvent: opts.onEvent,
  })
  const runner = new Runner({ tracingDisabled: true })

  trace.emit({
    kind: "run_started",
    agent: "orchestrator",
    model: defaultModelLabel,
    payload: {
      system: "orchestrated",
      variant: opts.request.variant,
      question: opts.request.question,
      packSha256: opts.pack.packSha256,
      maxToolCalls: budget.config.maxToolCalls,
    },
  })

  let synthesis: SynthesisOutput | null = null
  let runStatus: "completed" | "limit_reached" | "cancelled" | "failed" =
    "completed"

  try {
    // Stage 1: Coordinator
    budget.checkBeforeAction()
    const coordModel = roleModelFor("coordinator")
    const coordLabel = roleLabelFor("coordinator")
    const coordTools = createInvestigationTools({
      agentName: "coordinator",
      modelName: coordLabel,
      state,
      budget,
      trace,
    }).coordinator
    const coordinator = createCoordinatorAgent(coordModel, coordTools, effort)

    trace.emit({
      kind: "agent_started",
      agent: "coordinator",
      model: coordLabel,
      payload: { stage: 1, role: "coordinator" },
    })

    const coordRes = await runner.run(
      coordinator,
      `Operational question (as of ${opts.request.asOf}): ${opts.request.question}`,
      {
        maxTurns: budget.config.maxTurnsPerAgent,
        signal: budget.config.signal,
      }
    )
    const coordUsage = extractUsage(coordRes as never)
    trace.addUsage(coordUsage)
    const plan = coordRes.finalOutput as CoordinatorPlan
    trace.emit({
      kind: "plan_recorded",
      agent: "coordinator",
      model: coordLabel,
      payload: { plan },
      usage: coordUsage,
    })
    trace.emit({
      kind: "agent_completed",
      agent: "coordinator",
      model: coordLabel,
      payload: { hypothesesCount: state.hypotheses.length },
      usage: coordUsage,
    })

    // Stage 2: Parallel investigators (Product Data + Operational Evidence)
    budget.checkBeforeAction()
    const prodModel = roleModelFor("product_data_investigator")
    const prodLabel = roleLabelFor("product_data_investigator")
    const opsModel = roleModelFor("operational_investigator")
    const opsLabel = roleLabelFor("operational_investigator")

    const productAgent = createProductDataAgent(
      prodModel,
      createInvestigationTools({
        agentName: "product_data_investigator",
        modelName: prodLabel,
        state,
        budget,
        trace,
      }).productData,
      effort
    )
    const opsAgent = createOperationalAgent(
      opsModel,
      createInvestigationTools({
        agentName: "operational_investigator",
        modelName: opsLabel,
        state,
        budget,
        trace,
      }).operational,
      effort
    )

    trace.emit({
      kind: "agent_started",
      agent: "product_data_investigator",
      model: prodLabel,
      payload: { stage: 2, parallel: true, tasks: plan.productDataTasks },
    })
    trace.emit({
      kind: "agent_started",
      agent: "operational_investigator",
      model: opsLabel,
      payload: { stage: 2, parallel: true, tasks: plan.operationalTasks },
    })

    const [prodRes, opsRes] = await Promise.all([
      runner.run(
        productAgent,
        `Investigate Kestrel onboarding drop (${plan.preWindow.from}..${plan.preWindow.to} vs ${plan.postWindow.from}..${plan.postWindow.to}). Assigned tasks:\n${plan.productDataTasks.map((t) => `- ${t}`).join("\n")}`,
        {
          maxTurns: Math.min(budget.config.maxTurnsPerAgent, 5),
          signal: budget.config.signal,
        }
      ),
      runner.run(
        opsAgent,
        `Investigate Kestrel deployments, feature flags, source freshness, join integrity, and support tickets. Assigned tasks:\n${plan.operationalTasks.map((t) => `- ${t}`).join("\n")}`,
        {
          maxTurns: Math.min(budget.config.maxTurnsPerAgent, 5),
          signal: budget.config.signal,
        }
      ),
    ])

    const prodUsage = extractUsage(prodRes as never)
    const opsUsage = extractUsage(opsRes as never)
    trace.addUsage(prodUsage)
    trace.addUsage(opsUsage)

    trace.emit({
      kind: "agent_completed",
      agent: "product_data_investigator",
      model: prodLabel,
      payload: { summary: String(prodRes.finalOutput ?? "").slice(0, 500) },
      usage: prodUsage,
    })
    trace.emit({
      kind: "agent_completed",
      agent: "operational_investigator",
      model: opsLabel,
      payload: { summary: String(opsRes.finalOutput ?? "").slice(0, 500) },
      usage: opsUsage,
    })

    // Stage 3: Independent Challenger
    budget.checkBeforeAction()
    const chalModel = roleModelFor("independent_challenger")
    const chalLabel = roleLabelFor("independent_challenger")
    const challenger = createChallengerAgent(
      chalModel,
      createInvestigationTools({
        agentName: "independent_challenger",
        modelName: chalLabel,
        state,
        budget,
        trace,
      }).challenger,
      effort
    )

    trace.emit({
      kind: "agent_started",
      agent: "independent_challenger",
      model: chalLabel,
      payload: { stage: 3, existingObservations: state.observations.length },
    })

    const alreadyRan = state.tests.map((t) => t.testId).join(", ") || "none"
    const chalRes = await runner.run(
      challenger,
      `Challenge the preliminary findings below. Already executed tests: [${alreadyRan}] — DO NOT re-run tests that already ran unless needed. Ensure T9 (non-SSO organic control) and any missing falsification tests are run.\n\nProduct Data Findings:\n${String(prodRes.finalOutput ?? "")}\n\nOperational Findings:\n${String(opsRes.finalOutput ?? "")}\n\n${formatObservationsForSynthesis(state)}`,
      {
        maxTurns: budget.config.maxTurnsPerAgent,
        signal: budget.config.signal,
      }
    )
    const chalUsage = extractUsage(chalRes as never)
    trace.addUsage(chalUsage)
    trace.emit({
      kind: "agent_completed",
      agent: "independent_challenger",
      model: chalLabel,
      payload: { summary: String(chalRes.finalOutput ?? "").slice(0, 500) },
      usage: chalUsage,
    })

    // Stage 4: Evidence & Decision Synthesis (no tools; strictly grounds against recorded state)
    budget.checkBeforeAction()
    const synModel = roleModelFor("synthesis")
    const synLabel = roleLabelFor("synthesis")
    const synthesizer = createSynthesisAgent(synModel, effort)

    trace.emit({
      kind: "agent_started",
      agent: "synthesis",
      model: synLabel,
      payload: { stage: 4, observationCount: state.observations.length },
    })

    const synRes = await runner.run(
      synthesizer,
      `Synthesize a source-backed investigation report for:\n"${opts.request.question}"\n\n${formatObservationsForSynthesis(state)}\n\nChallenger Critique:\n${String(chalRes.finalOutput ?? "")}`,
      {
        maxTurns: 3,
        signal: budget.config.signal,
      }
    )
    const synUsage = extractUsage(synRes as never)
    trace.addUsage(synUsage)
    synthesis = synRes.finalOutput as SynthesisOutput
    for (const c of synthesis.claims) {
      trace.emit({
        kind: "claim_proposed",
        agent: "synthesis",
        model: synLabel,
        payload: {
          claimId: c.id,
          category: c.hypothesisCategory,
          evidenceIds: c.evidenceIds,
          isQuasiExperimental: c.isQuasiExperimental,
        },
      })
    }
    trace.emit({
      kind: "agent_completed",
      agent: "synthesis",
      model: synLabel,
      payload: { claimsProposed: synthesis.claims.length },
      usage: synUsage,
    })
  } catch (err) {
    if (err instanceof CancelledRunError || budget.config.signal?.aborted) {
      runStatus = "cancelled"
      trace.emit({
        kind: "run_cancelled",
        agent: "orchestrator",
        model: defaultModelLabel,
        payload: { reason: "Cancelled by operator signal." },
      })
    } else if (
      err instanceof BudgetExceededError ||
      budget.limitReached ||
      (err instanceof Error && /MaxTurnsExceeded/i.test(err.name + err.message))
    ) {
      runStatus = "limit_reached"
      trace.emit({
        kind: "limit_reached",
        agent: "orchestrator",
        model: defaultModelLabel,
        payload: {
          reason:
            budget.limitReason ??
            (err instanceof Error ? err.message : "Run budget limit reached."),
          toolCalls: budget.toolCalls,
        },
      })
    } else {
      runStatus = "failed"
      trace.emit({
        kind: "error",
        agent: "orchestrator",
        model: defaultModelLabel,
        payload: {
          error:
            err instanceof Error ? err.message : "Unexpected orchestration error.",
        },
      })
    }
  }

  const completedAtMs = Date.now()
  const record = assembleInvestigationRecord({
    runId: opts.runId,
    request: opts.request,
    system:
      opts.executionMode === "deterministic-fixture"
        ? "deterministic-fixture"
        : "orchestrated",
    executionMode: opts.executionMode ?? "live-model",
    defaultModel: defaultModelLabel,
    reasoningEffort: effort,
    roleModels: {
      coordinator: roleLabelFor("coordinator"),
      product_data_investigator: roleLabelFor("product_data_investigator"),
      operational_investigator: roleLabelFor("operational_investigator"),
      independent_challenger: roleLabelFor("independent_challenger"),
      synthesis: roleLabelFor("synthesis"),
    },
    state,
    trace,
    synthesis,
    runStatus,
    startedAtIso,
    completedAtIso: new Date(completedAtMs).toISOString(),
    durationMs: Math.max(1, completedAtMs - startedAtMs),
    totalToolCalls: budget.toolCalls,
    totalUsage: trace.totalUsage,
  })

  if (runStatus === "completed") {
    trace.emit({
      kind: "run_completed",
      agent: "orchestrator",
      model: defaultModelLabel,
      payload: {
        status: record.trace.status,
        claims: record.claims.length,
        observations: record.observations.length,
      },
      usage: trace.totalUsage,
    })
  }

  return record
}
