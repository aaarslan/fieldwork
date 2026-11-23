import { lazy, Suspense } from "react"
import { TopBar } from "@/ui/components/TopBar"
import { parseAppRoute, useAppLocation } from "@/ui/lib/router"
import { LandingPage } from "@/ui/pages/LandingPage"

const WorkspacePage = lazy(() => import("@/ui/pages/WorkspacePage").then((page) => ({ default: page.WorkspacePage })))
const EvaluationsPage = lazy(() => import("@/ui/pages/EvaluationsPage").then((page) => ({ default: page.EvaluationsPage })))
const HowItWorksPage = lazy(() => import("@/ui/pages/HowItWorksPage").then((page) => ({ default: page.HowItWorksPage })))
const LivePage = lazy(() => import("@/ui/pages/LivePage").then((page) => ({ default: page.LivePage })))

export function App() {
  const { pathname, search } = useAppLocation()
  const route = parseAppRoute(pathname)

  return (
    <div className="fw-shell">
      <TopBar route={route} />
      <Suspense fallback={<main className="fw-page" aria-busy="true">Opening {route.name === "investigation" ? "the recorded investigation" : "Fieldwork"}…</main>}>
        {route.name === "landing" && <LandingPage />}
        {route.name === "investigation" && (
          <WorkspacePage key={route.runId} runId={route.runId} search={search} />
        )}
        {route.name === "evaluations" && <EvaluationsPage />}
        {route.name === "how-it-works" && <HowItWorksPage />}
        {route.name === "live" && <LivePage />}
      </Suspense>
    </div>
  )
}
