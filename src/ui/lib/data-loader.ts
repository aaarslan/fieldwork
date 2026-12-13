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
  if (!/^[a-z0-9-]+$/i.test(runId)) {
    return Promise.reject(new Error(`Invalid recorded run identifier "${runId}".`))
  }
  let promise = runCache.get(runId)
  if (!promise) {
    promise = fetch(`/data/runs/${runId}.json`)
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Recorded run "${runId}" was not found (HTTP ${res.status}).`)
        }
        return res.json()
      })
      .then((json) => InvestigationRecordSchema.parse(json))
      .catch((err) => {
        runCache.delete(runId)
        throw err
      })
    runCache.set(runId, promise)
  }
  return promise
}

export function loadEvalReport(): Promise<EvalReport | null> {
  if (!evalCache) {
    evalCache = fetch("/data/evals.json")
      .then((res) => {
        if (res.status === 404) return null
        if (!res.ok) {
          throw new Error(`Failed to load evaluation report (HTTP ${res.status}).`)
        }
        return res.json()
      })
      .then((json) => (json ? EvalReportSchema.parse(json) : null))
      .catch((err) => {
        evalCache = null
        throw err
      })
  }
  return evalCache
}
