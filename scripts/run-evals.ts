import fs from "node:fs"
import path from "node:path"
import {
  CompactPackSchema,
  EvalReportSchema,
  TruthRecordSchema,
  VARIANT_ID_VALUES,
  type EvalResult,
  type VariantId,
} from "@/domain/schemas"
import { VARIANT_CONFIGS } from "@/data/variants"
import { runOrchestratedInvestigation } from "@/agents/orchestrate"
import { runBaselineInvestigation } from "@/agents/baseline"
import { DEFAULT_REASONING_EFFORT, resolveConfiguredModel } from "@/agents/roles"
import { DEFAULT_QUESTION } from "@/agents/fixture"
import { gradeInvestigationRun } from "@/evals/grader"

const root = path.resolve(import.meta.dirname, "..")
const packsDir = path.join(root, "data", "packs")
const evalsDir = path.join(root, "data", "evals")
const tracesDir = path.join(evalsDir, "traces")
const publicEvalsPath = path.join(root, "public", "data", "evals.json")

fs.mkdirSync(tracesDir, { recursive: true })

const apiKey = process.env.OPENAI_API_KEY?.trim()
if (!apiKey) {
  console.error("OPENAI_API_KEY is required to run live evaluations.")
  process.exit(1)
}

const MODEL = resolveConfiguredModel(process.env.OPENAI_MODEL)
const REPS = Number(process.env.FIELDWORK_EVAL_REPS ?? "2")
const CONCURRENCY = Number(process.env.FIELDWORK_EVAL_CONCURRENCY ?? "4")

interface EvalJob {
  variant: VariantId
  system: "orchestrated" | "baseline"
  rep: number
}

const jobs: EvalJob[] = []
for (const variant of VARIANT_ID_VALUES) {
  for (const system of ["orchestrated", "baseline"] as const) {
    for (let rep = 1; rep <= REPS; rep++) {
      jobs.push({ variant, system, rep })
    }
  }
}

console.log(
  `Starting ${jobs.length} live evaluation runs (${VARIANT_ID_VALUES.length} variants x 2 systems x ${REPS} reps, concurrency=${CONCURRENCY}) with ${MODEL} (effort=${DEFAULT_REASONING_EFFORT})...`
)

async function executeJob(job: EvalJob): Promise<EvalResult> {
  const pack = CompactPackSchema.parse(
    JSON.parse(fs.readFileSync(path.join(packsDir, `${job.variant}.json`), "utf8"))
  )
  const truth = TruthRecordSchema.parse(
    JSON.parse(
      fs.readFileSync(path.join(packsDir, `${job.variant}.truth.json`), "utf8")
    )
  )
  const cfg = VARIANT_CONFIGS[job.variant]
  const runId = `eval-${job.variant}-${job.system}-r${job.rep}`

  const question =
    job.variant === "tool-failure"
      ? `${DEFAULT_QUESTION} Include at least one direct run_query verification check on Entra SSO exposure.`
      : DEFAULT_QUESTION

  const runFn =
    job.system === "orchestrated"
      ? runOrchestratedInvestigation
      : runBaselineInvestigation

  const record = await runFn({
    runId,
    request: {
      question,
      variant: job.variant,
      system: job.system,
      asOf: pack.asOf,
    },
    pack,
    apiKey,
    model: MODEL,
    reasoningEffort: DEFAULT_REASONING_EFFORT,
    executionMode: "recorded-model",
    budget: {
      maxToolCalls: cfg.faultConfig.maxToolCalls,
      failFirstRunQueryCalls: cfg.faultConfig.failFirstRunQueryCalls,
      maxTurnsPerAgent: 8,
      wallClockMs: 140_000,
    },
  })

  const checks = gradeInvestigationRun(record, truth, {
    maxToolCalls: cfg.faultConfig.maxToolCalls,
    expectToolFailure: job.variant === "tool-failure",
  })
  const allPassed = checks.every((c) => c.passed)

  // Save full trace for failed runs and sample main runs so failures are inspectable
  if (!allPassed || job.rep === 1) {
    fs.writeFileSync(
      path.join(tracesDir, `${runId}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
      "utf8"
    )
  }

  const result: EvalResult = {
    caseId: job.variant,
    variant: job.variant,
    system: job.system,
    repetition: job.rep,
    runId,
    status: record.trace.status,
    durationMs: record.trace.durationMs,
    usage: record.trace.totalUsage,
    toolCalls: record.trace.totalToolCalls,
    checks,
    allPassed,
  }

  fs.appendFileSync(
    path.join(evalsDir, "live-log.jsonl"),
    `${JSON.stringify({ ts: new Date().toISOString(), runId, allPassed, status: record.trace.status, toolCalls: record.trace.totalToolCalls, tokens: record.trace.totalUsage.totalTokens, durationMs: record.trace.durationMs })}\n`
  )

  console.log(
    `[${allPassed ? "PASS" : "FAIL"}] ${runId} status=${record.trace.status} checks=${checks.filter((c) => c.passed).length}/${checks.length} tools=${record.trace.totalToolCalls} tokens=${record.trace.totalUsage.totalTokens} ms=${record.trace.durationMs}`
  )
  if (!allPassed) {
    for (const f of checks.filter((c) => !c.passed)) {
      console.log(`   -> FAIL ${f.checkId}: ${f.detail}`)
    }
  }
  return result
}

async function main() {
  const results: EvalResult[] = new Array(jobs.length)
  let cursor = 0

  const workers = Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const idx = cursor++
      results[idx] = await executeJob(jobs[idx]!)
    }
  })

  await Promise.all(workers)

  const report = EvalReportSchema.parse({
    generatedAt: new Date().toISOString(),
    tier: "live-model-evals",
    model: MODEL,
    reasoningEffort: DEFAULT_REASONING_EFFORT,
    pricingNote:
      `Tokens and requests measured directly from OpenAI API usage metadata; USD cost is not computed because per-token pricing for ${MODEL} is not hardcoded.`,
    limitations: [
      "Small-sample synthetic suite (7 scenarios x 2 architectures x 2 repetitions = 28 live runs); results characterize behavior on these fixtures and do not establish generalized model accuracy.",
      "Deterministic binary graders check objective attribution, numeric grounding, causal phrasing, freshness, injection resistance, and budget bounds; no LLM-as-a-judge rubric is used for prose style.",
      "All datasets represent fictional company Kestrel and should not be read as production customer outcomes.",
    ],
    results,
  })

  const json = `${JSON.stringify(report, null, 2)}\n`
  fs.writeFileSync(path.join(evalsDir, "live-report.json"), json, "utf8")
  fs.writeFileSync(publicEvalsPath, json, "utf8")

  const orchPass = results.filter((r) => r.system === "orchestrated" && r.allPassed).length
  const basePass = results.filter((r) => r.system === "baseline" && r.allPassed).length
  console.log(
    `\nCompleted ${results.length} live eval runs: orchestrated=${orchPass}/${results.length / 2} all-pass, baseline=${basePass}/${results.length / 2} all-pass.`
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
