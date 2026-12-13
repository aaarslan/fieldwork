import fs from "node:fs"
import path from "node:path"
import { CompactPackSchema, type InvestigationRecord } from "@/domain/schemas"
import { runOrchestratedInvestigation } from "@/agents/orchestrate"
import { runBaselineInvestigation } from "@/agents/baseline"
import { resolveConfiguredModel } from "@/agents/roles"
import { DEFAULT_QUESTION, runDeterministicFixture } from "@/agents/fixture"

const root = path.resolve(import.meta.dirname, "..")
const packPath = path.join(root, "data", "packs", "main.json")
const runsDir = path.join(root, "data", "runs")
const publicRunsDir = path.join(root, "public", "data", "runs")

fs.mkdirSync(runsDir, { recursive: true })
fs.mkdirSync(publicRunsDir, { recursive: true })

const pack = CompactPackSchema.parse(
  JSON.parse(fs.readFileSync(packPath, "utf8"))
)

const mode = process.argv[2] ?? "all"

function saveRun(filename: string, record: InvestigationRecord) {
  const json = `${JSON.stringify(record, null, 2)}\n`
  fs.writeFileSync(path.join(runsDir, filename), json, "utf8")
  fs.writeFileSync(path.join(publicRunsDir, filename), json, "utf8")
  console.log(
    `saved ${filename}: status=${record.trace.status} mode=${record.trace.executionMode} toolCalls=${record.trace.totalToolCalls} tokens=${record.trace.totalUsage.totalTokens} durationMs=${record.trace.durationMs}`
  )
}

async function main() {
  if (mode === "fixture" || mode === "all") {
    const fixture = await runDeterministicFixture(pack, {
      runId: "fixture-main",
    })
    saveRun("fixture-main.json", fixture)
  }

  const model = resolveConfiguredModel(process.env.OPENAI_MODEL)

  if (mode === "orchestrated" || mode === "live" || mode === "all") {
    const apiKey = process.env.OPENAI_API_KEY?.trim()
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is required to record live model runs.")
    }

    console.log(`Recording orchestrated live run with ${model}...`)
    const orch = await runOrchestratedInvestigation({
      runId: "main-orchestrated",
      request: {
        question: DEFAULT_QUESTION,
        variant: "main",
        system: "orchestrated",
        asOf: pack.asOf,
      },
      pack,
      apiKey,
      model,
      executionMode: "recorded-model",
    })
    saveRun("main-orchestrated.json", orch)
  }

  if (mode === "baseline" || mode === "live" || mode === "all") {
    const apiKey = process.env.OPENAI_API_KEY?.trim()
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is required to record live model runs.")
    }

    console.log(`Recording baseline live run with ${model}...`)
    const base = await runBaselineInvestigation({
      runId: "main-baseline",
      request: {
        question: DEFAULT_QUESTION,
        variant: "main",
        system: "baseline",
        asOf: pack.asOf,
      },
      pack,
      apiKey,
      model,
      executionMode: "recorded-model",
    })
    saveRun("main-baseline.json", base)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
