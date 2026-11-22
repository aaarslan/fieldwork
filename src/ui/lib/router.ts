import { useEffect, useState } from "react"
import type { HypothesisCategory, SourceId } from "@/domain/schemas"
import type { CounterfactualOptions } from "@/verify/recompute"

export type AppRoute =
  | { name: "landing" }
  | { name: "investigation"; runId: string }
  | { name: "evaluations" }
  | { name: "how-it-works" }
  | { name: "live" }

export type WorkspaceTab =
  | "canvas"
  | "narrative"
  | "charts"
  | "trace"
  | "challenge"

export interface WorkspaceDeepLink {
  node: string | null
  t: number | null
  view: WorkspaceTab | null
  cf: CounterfactualOptions
}

export function parseAppRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, "") || "/"
  if (clean === "/") return { name: "landing" }
  if (clean === "/evaluations") return { name: "evaluations" }
  if (clean === "/how-it-works") return { name: "how-it-works" }
  if (clean === "/live") return { name: "live" }
  if (clean.startsWith("/investigation/")) {
    const runId = decodeURIComponent(clean.slice("/investigation/".length))
    return { name: "investigation", runId: runId || "main-orchestrated" }
  }
  if (clean === "/investigation") {
    return { name: "investigation", runId: "main-orchestrated" }
  }
  return { name: "landing" }
}

export function encodeCounterfactual(cf: CounterfactualOptions): string {
  const parts: string[] = []
  if (cf.excludedSources && cf.excludedSources.length > 0) {
    parts.push(`ex=${cf.excludedSources.join(",")}`)
  }
  if (cf.assumptions?.dedupSignups === false) {
    parts.push("dd=0")
  }
  if (cf.assumptions?.windowDays && cf.assumptions.windowDays !== 14) {
    parts.push(`wd=${cf.assumptions.windowDays}`)
  }
  if (cf.comparisonWindowWeeks === 2) {
    parts.push("wk=2")
  }
  if (cf.primaryHypothesisCategory) {
    parts.push(`ph=${cf.primaryHypothesisCategory}`)
  }
  return parts.join(";")
}

export function decodeCounterfactual(raw: string | null): CounterfactualOptions {
  if (!raw) return {}
  const cf: CounterfactualOptions = {}
  for (const part of raw.split(";")) {
    const [k, v] = part.split("=")
    if (!k || !v) continue
    if (k === "ex") {
      const valid = v
        .split(",")
        .filter(
          (s): s is SourceId =>
            s === "events_accounts" ||
            s === "deployments_flags" ||
            s === "support_tickets"
        )
      if (valid.length > 0) cf.excludedSources = valid
    } else if (k === "dd" && v === "0") {
      cf.assumptions = { ...cf.assumptions, dedupSignups: false }
    } else if (k === "wd" && (v === "7" || v === "14" || v === "21")) {
      cf.assumptions = {
        ...cf.assumptions,
        windowDays: Number(v) as 7 | 14 | 21,
      }
    } else if (k === "wk" && v === "2") {
      cf.comparisonWindowWeeks = 2
    } else if (
      k === "ph" &&
      (v === "release_regression" ||
        v === "mix_shift" ||
        v === "instrumentation_duplicate" ||
        v === "internal_qa_spike" ||
        v === "pricing_or_checklist_red_herring")
    ) {
      cf.primaryHypothesisCategory = v as HypothesisCategory
    }
  }
  return cf
}

export function parseDeepLink(search: string): WorkspaceDeepLink {
  const sp = new URLSearchParams(search)
  const viewRaw = sp.get("view")
  const view: WorkspaceTab | null =
    viewRaw === "canvas" ||
    viewRaw === "narrative" ||
    viewRaw === "charts" ||
    viewRaw === "trace" ||
    viewRaw === "challenge"
      ? viewRaw
      : null
  const tRaw = sp.get("t")
  const tNum = tRaw !== null && /^\d+$/.test(tRaw) ? Number(tRaw) : null
  return {
    node: sp.get("node"),
    t: tNum,
    view,
    cf: decodeCounterfactual(sp.get("cf")),
  }
}

export function buildDeepLinkSearch(state: WorkspaceDeepLink): string {
  const sp = new URLSearchParams()
  if (state.view) sp.set("view", state.view)
  if (state.node) sp.set("node", state.node)
  if (state.t !== null) sp.set("t", String(state.t))
  const cfStr = encodeCounterfactual(state.cf)
  if (cfStr) sp.set("cf", cfStr)
  const qs = sp.toString()
  return qs ? `?${qs}` : ""
}

export function navigate(to: string, replace = false) {
  if (replace) {
    window.history.replaceState({}, "", to)
  } else {
    window.history.pushState({}, "", to)
  }
  window.dispatchEvent(new PopStateEvent("popstate"))
}

export function useAppLocation() {
  const [loc, setLoc] = useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }))

  useEffect(() => {
    const sync = () =>
      setLoc({
        pathname: window.location.pathname,
        search: window.location.search,
      })
    window.addEventListener("popstate", sync)
    return () => window.removeEventListener("popstate", sync)
  }, [])

  return loc
}
