import { TopBar } from "@/ui/components/TopBar"
import { parseAppRoute, useAppLocation } from "@/ui/lib/router"
import { EvaluationsPage } from "@/ui/pages/EvaluationsPage"
import { HowItWorksPage } from "@/ui/pages/HowItWorksPage"
import { LandingPage } from "@/ui/pages/LandingPage"
import { LivePage } from "@/ui/pages/LivePage"
import { WorkspacePage } from "@/ui/pages/WorkspacePage"

export function App() {
  const { pathname, search } = useAppLocation()
  const route = parseAppRoute(pathname)

  return (
    <div className="fw-shell">
      <TopBar route={route} />
      {route.name === "landing" && <LandingPage />}
      {route.name === "investigation" && (
        <WorkspacePage key={route.runId} runId={route.runId} search={search} />
      )}
      {route.name === "evaluations" && <EvaluationsPage />}
      {route.name === "how-it-works" && <HowItWorksPage />}
      {route.name === "live" && <LivePage />}
    </div>
  )
}
