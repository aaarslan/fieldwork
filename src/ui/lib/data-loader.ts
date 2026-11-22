import {
  CompactPackSchema,
  EvalReportSchema,
  InvestigationRecordSchema,
  type CompactPack,
  type EvalReport,
  type InvestigationRecord,
} from "@/domain/schemas"

const packCache = new Map<string, Promise<CompactPack>>()
const runCache = new Map<string, Promise<InvestigationRecord>>()
let evalCache: Promise<EvalReport | null> | null = null

export function loadMainPack(): Promise<CompactPack> {
  let promise = packCache.get("main")
  if (!promise) {
    promise = fetch("/data/main.json")
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load main data pack (${res.status})`)
        return res.json()
      })
      .then((json) => CompactPackSchema.parse(json))
    packCache.set("main", promise)
  }
  return promise
}

export const AVAILABLE_RUN_IDS = [
  "main-orchestrated",
  "main-baseline",
  "fixture-main",
] as const

export function loadRecordedRun(runId: string): Promise<InvestigationRecord> {
  const safeId = /^[a-z0-9-]+$/i.test(runId) ? runId : "main-orchestrated"
  let promise = runCache.get(safeId)
  if (!promise) {
    promise = fetch(`/data/runs/${safeId}.json`)
      .then(async (res) => {
        if (!res.ok && safeId !== "fixture-main") {
          const fallback = await fetch("/data/runs/fixture-main.json")
          if (!fallback.ok) {
            throw new Error(`Recorded run "${safeId}" unavailable (${res.status})`)
          }
          return fallback.json()
        }
        if (!res.ok) {
          throw new Error(`Recorded run "${safeId}" unavailable (${res.status})`)
        }
        return res.json()
      })
      .then((json) => InvestigationRecordSchema.parse(json))
    runCache.set(safeId, promise)
  }
  return promise
}

export function loadEvalReport(): Promise<EvalReport | null> {
  if (!evalCache) {
    evalCache = fetch("/data/evals.json")
      .then((res) => {
        if (!res.ok) return null
        return res.json()
      })
      .then((json) => (json ? EvalReportSchema.parse(json) : null))
      .catch(() => null)
  }
  return evalCache
}
