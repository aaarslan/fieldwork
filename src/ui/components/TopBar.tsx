import type { AppRoute } from "@/ui/lib/router"
import { navigate } from "@/ui/lib/router"
import { ThemeToggle } from "./ThemeToggle"

interface TopBarProps {
  route: AppRoute
}

export function TopBar({ route }: TopBarProps) {
  const go = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return
    }
    e.preventDefault()
    navigate(href)
  }

  return (
    <header className="fw-topbar">
      <div className="fw-ruler" aria-hidden="true" />
      <div className="fw-topbar-inner">
        <a href="/" className="fw-brand" onClick={go("/")}>
          <span className="fw-brand-mark" aria-hidden="true">
            FW
          </span>
          <span>Fieldwork</span>
        </a>

        <nav className="fw-nav" aria-label="Primary navigation">
          <a
            href="/"
            onClick={go("/")}
            aria-current={route.name === "landing" ? "page" : undefined}
          >
            Overview
          </a>
          <a
            href="/investigation/main-orchestrated"
            onClick={go("/investigation/main-orchestrated")}
            aria-current={route.name === "investigation" ? "page" : undefined}
          >
            Investigation
          </a>
          <a
            href="/evaluations"
            onClick={go("/evaluations")}
            aria-current={route.name === "evaluations" ? "page" : undefined}
          >
            Evaluations
          </a>
          <a
            href="/how-it-works"
            onClick={go("/how-it-works")}
            aria-current={route.name === "how-it-works" ? "page" : undefined}
          >
            How It Works
          </a>
          <a
            href="/live"
            onClick={go("/live")}
            aria-current={route.name === "live" ? "page" : undefined}
          >
            Live Mode
          </a>
        </nav>

        <div className="fw-topbar-right">
          <span className="fw-synthetic-pill">
            Synthetic data · fictional company (Kestrel)
          </span>
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
