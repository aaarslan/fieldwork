import {
  Runner,
  setDefaultOpenAIKey,
  setTracingDisabled,
} from "@openai/agents"
import type { AgentUsage, InvestigationRecord } from "@/domain/schemas"
import { assembleInvestigationRecord } from "./assemble"
import {
  BudgetExceededError,
  CancelledRunError,
  RunBudgetController,
} from "./budget"
import type { RunInvestigationOptions } from "./orchestrate"
import {
  createBaselineSingleAgent,
  DEFAULT_MODEL,
  DEFAULT_REASONING_EFFORT,
  type SynthesisOutput,
} from "./roles"
import { createInvestigationRunState, createInvestigationTools } from "./tools"
import { TraceCollector } from "./trace"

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

export async function runBaselineInvestigation(
  opts: RunInvestigationOptions
): Promise<InvestigationRecord> {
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

  const state = createInvestigationRunState(opts.pack)
  const budget = new RunBudgetController(opts.budget, startedAtMs)
  const trace = new TraceCollector(opts.runId, {
    startedAtMs,
    onEvent: opts.onEvent,
  })
  const runner = new Runner({ tracingDisabled: true })

  trace.emit({
    kind: "run_started",
    agent: "baseline_investigator",
    model: defaultModelLabel,
    payload: {
      system: "baseline",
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
    const tools = createInvestigationTools({
      agentName: "baseline_investigator",
      modelName: defaultModelLabel,
      state,
      budget,
      trace,
    }).all

    const agent = createBaselineSingleAgent(defaultModel, tools, effort)
    trace.emit({
      kind: "agent_started",
      agent: "baseline_investigator",
      model: defaultModelLabel,
      payload: { stage: 1, role: "baseline_single_agent" },
    })

    const res = await runner.run(
      agent,
      `Operational question (as of ${opts.request.asOf}): ${opts.request.question}`,
      {
        // Give single agent comparable total turn headroom (up to 20 turns, capped by same tool budget)
        maxTurns: Math.min(20, Math.max(budget.config.maxTurnsPerAgent * 2, 14)),
        signal: budget.config.signal,
      }
    )

    const usage = extractUsage(res as never)
    trace.addUsage(usage)
    synthesis = res.finalOutput as SynthesisOutput
    for (const c of synthesis.claims) {
      trace.emit({
        kind: "claim_proposed",
        agent: "baseline_investigator",
        model: defaultModelLabel,
        payload: {
          claimId: c.id,
          category: c.hypothesisCategory,
          evidenceIds: c.evidenceIds,
        },
      })
    }
    trace.emit({
      kind: "agent_completed",
      agent: "baseline_investigator",
      model: defaultModelLabel,
      payload: { claimsProposed: synthesis.claims.length },
      usage,
    })
  } catch (err) {
    if (err instanceof CancelledRunError || budget.config.signal?.aborted) {
      runStatus = "cancelled"
      trace.emit({
        kind: "run_cancelled",
        agent: "baseline_investigator",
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
        agent: "baseline_investigator",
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
        agent: "baseline_investigator",
        model: defaultModelLabel,
        payload: {
          error:
            err instanceof Error ? err.message : "Unexpected baseline error.",
        },
      })
    }
  }

  const completedAtMs = Date.now()
  const record = assembleInvestigationRecord({
    runId: opts.runId,
    request: opts.request,
    system: "baseline",
    executionMode: opts.executionMode ?? "live-model",
    defaultModel: defaultModelLabel,
    reasoningEffort: effort,
    roleModels: { baseline_investigator: defaultModelLabel },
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
      agent: "baseline_investigator",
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
