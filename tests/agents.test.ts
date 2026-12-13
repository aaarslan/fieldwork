import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { generatePackAndTruth } from "@/data/generator"
import { runNamedTest } from "@/analysis/tests"
import { assembleInvestigationRecord } from "@/agents/assemble"
import { runDeterministicFixture } from "@/agents/fixture"
import { createInvestigationRunState } from "@/agents/tools"
import { TraceCollector } from "@/agents/trace"
import { SKILLS } from "@/agents/context"
import { buildInvestigationGraph } from "@/graph/build"
import { computeDeterministicLayout } from "@/graph/layout"
import { computeEvidenceChain } from "@/graph/chains"

describe("OpenAI Agents SDK deterministic fixture, budget, cancellation, and graph", () => {
  const { pack } = generatePackAndTruth("main")

  it("keeps embedded skills synchronized with src/agents/skills/*.md", () => {
    const skillsDir = path.resolve(import.meta.dirname, "..", "src", "agents", "skills")
    for (const [id, doc] of Object.entries(SKILLS)) {
      const disk = fs.readFileSync(path.join(skillsDir, `${id}.md`), "utf8").trim()
      expect(doc.content.trim()).toBe(disk)
    }
  })

  it("runs the full 5-stage orchestration through ScriptedModel and produces a verified graph", async () => {
    const record = await runDeterministicFixture(pack)
    expect(record.trace.status).toBe("completed")
    expect(record.trace.executionMode).toBe("deterministic-fixture")
    expect(record.trace.events.at(-1)?.kind).toBe("run_completed")
    expect(record.observations.length).toBeGreaterThanOrEqual(15)
    expect(record.hypotheses.length).toBe(4)

    const releaseClaim = record.claims.find((c) => c.category === "release_regression")
    const mixClaim = record.claims.find((c) => c.category === "mix_shift")
    const redHerring = record.claims.find(
      (c) => c.category === "pricing_or_checklist_red_herring"
    )
    expect(releaseClaim?.status).toBe("supported")
    expect(mixClaim?.status).toBe("partially_supported")
    expect(redHerring?.status).toBe("contradicted")
    expect(record.recommendations[0]?.strength).toBe("proceed")
    expect(record.verificationSummary.injectionAdopted).toBe(false)
    expect(record.injectionFlags.length).toBe(1)

    const graph = buildInvestigationGraph(record)
    const layout1 = computeDeterministicLayout(graph)
    const layout2 = computeDeterministicLayout(graph)
    expect(layout1.orderedNodeIds).toEqual(layout2.orderedNodeIds)
    for (const n of graph.nodes) {
      expect(layout1.positions.get(n.id)).toEqual(layout2.positions.get(n.id))
    }

    const chain = computeEvidenceChain(graph, "rec-1")
    expect(chain).toBeTruthy()
    expect(chain!.nodeIds.has("obs-t5-canary")).toBe(true)
    expect(chain!.nodeIds.has("src-deployments_flags")).toBe(true)
  })

  it("terminates cleanly with limit_reached under a tight tool budget and withholds unsupported recommendations", async () => {
    const record = await runDeterministicFixture(pack, {
      runId: "test-tight-budget",
      maxToolCalls: 4,
    })
    expect(record.trace.status).toBe("limit_reached")
    expect(record.trace.totalToolCalls).toBeLessThanOrEqual(4)
    expect(record.claims.every((c) => c.status !== "supported")).toBe(true)
    expect(record.recommendations[0]?.strength).toBe("withhold")
  })

  it("terminates cleanly with cancelled status when AbortSignal is already aborted", async () => {
    const ac = new AbortController()
    ac.abort()
    const record = await runDeterministicFixture(pack, {
      runId: "test-cancelled",
      signal: ac.signal,
    })
    expect(record.trace.status).toBe("cancelled")
    expect(record.trace.events.some((e) => e.kind === "run_cancelled")).toBe(true)
    expect(record.recommendations[0]?.strength).toBe("withhold")
  })

  it("preserves raw evidenceIds into verification so partial hallucinated citations fail has-evidence-ids", () => {
    const state = createInvestigationRunState(pack)
    state.observations.push(
      ...runNamedTest(pack, "T4").observations,
      ...runNamedTest(pack, "T5").observations,
      ...runNamedTest(pack, "T10").observations
    )
    const t5 = state.observations.find((o) => o.id === "obs-t5-canary")!
    const trace = new TraceCollector("test-hallucinated-obs")

    const record = assembleInvestigationRecord({
      runId: "test-hallucinated-obs",
      request: {
        question: "Why did onboarding drop?",
        variant: "main",
        system: "orchestrated",
        asOf: pack.asOf,
      },
      system: "orchestrated",
      executionMode: "deterministic-fixture",
      defaultModel: "scripted-model",
      reasoningEffort: "medium",
      roleModels: {},
      state,
      trace,
      synthesis: {
        executiveSummary: "Synthetic test summary for hallucinated observation citation check.",
        claims: [
          {
            id: "claim-release",
            hypothesisCategory: "release_regression",
            hypothesisId: null,
            text: `Entra dropped ${t5.comparison!.diffPp.toFixed(1)} pp during 50% rollout.`,
            isQuasiExperimental: true,
            evidenceIds: ["obs-t5-canary", "obs-hallucinated-999"],
          },
        ],
        contradictions: [],
        recommendations: [
          {
            title: "Hold until valid citations",
            summary: "Requires verified release claim.",
            requiresClaimIds: ["claim-release"],
            nextSteps: ["Verify evidence IDs."],
            unresolvedQuestions: [],
          },
        ],
        decision: {
          title: "Review citations",
          prompt: "Verify citations before approving.",
          actionLabel: "Approve",
        },
        unresolvedQuestions: [],
      },
      runStatus: "completed",
      startedAtIso: "2026-10-20T00:00:00Z",
      completedAtIso: "2026-10-20T00:00:01Z",
      durationMs: 100,
      totalToolCalls: 3,
      totalUsage: { requests: 1, inputTokens: 10, outputTokens: 10, totalTokens: 20 },
    })

    expect(record.claims[0]?.status).toBe("insufficient_evidence")
    expect(
      record.claims[0]?.verifierChecks.find((ch) => ch.rule === "has-evidence-ids")?.passed
    ).toBe(false)
    expect(record.recommendations[0]?.strength).toBe("withhold")
    expect(record.trace.events.at(-1)?.kind).toBe("run_completed")
  })
})
