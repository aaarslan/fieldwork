import { useEffect, useMemo, useState } from "react"
import { runNamedTest } from "@/analysis/tests"
import type { CompactPack } from "@/domain/schemas"
import { WeeklyTrendChart } from "@/ui/components/Charts"
import { loadMainPack } from "@/ui/lib/data-loader"
import { navigate } from "@/ui/lib/router"

export function LandingPage() {
  const [pack, setPack] = useState<CompactPack | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    loadMainPack()
      .then((p) => {
        if (active) setPack(p)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load data pack.")
      })
    return () => {
      active = false
    }
  }, [])

  const computed = useMemo(() => {
    if (!pack) return null
    const t1 = runNamedTest(pack, "T1")
    const t3 = runNamedTest(pack, "T3")
    return {
      comp: t1.observations[1]?.comparison ?? null,
      weeklyRows: t1.observations[2]?.rows ?? [],
      mix: t3.observations[2]?.mixAdjusted ?? null,
      coverage: `${pack.sources.events_accounts.coverageStart} through ${pack.sources.events_accounts.coverageEnd} (pack ${pack.packSha256.slice(0, 10)})`,
    }
  }, [pack])

  const go = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
    e.preventDefault()
    navigate(href)
  }

  return (
    <main className="fw-page">
      <section className="fw-landing-hero">
        <div>
          <p className="fw-eyebrow">Applied AI Investigation Workbench · Kestrel</p>
          <h1 className="fw-h1">
            Onboarding completion fell after v4.18. What changed, who was affected, and what should we do?
          </h1>
          <p className="fw-lead">
            Turn an ambiguous business problem into an investigation anyone can inspect.
            Every claim links to a reproducible query, deterministic statistical check,
            recorded agent trace, and explicit human approval gate.
          </p>

          {error && (
            <p className="fw-callout fw-callout-danger" role="alert">
              {error}
            </p>
          )}

          {computed?.comp && (
            <p className="fw-hero-stat">
              <strong>Computed from seeded Kestrel telemetry:</strong> 14-day onboarding
              completion dropped{" "}
              <span className="mono">
                <strong>{computed.comp.diffPp.toFixed(1)} pp</strong>
              </span>{" "}
              — from{" "}
              <span className="mono">
                {(computed.comp.rateA * 100).toFixed(1)}% ({computed.comp.numeratorA}/
                {computed.comp.denominatorA})
              </span>{" "}
              pre-release to{" "}
              <span className="mono">
                {(computed.comp.rateB * 100).toFixed(1)}% ({computed.comp.numeratorB}/
                {computed.comp.denominatorB})
              </span>{" "}
              post-release (95% Newcombe CI{" "}
              <span className="mono">
                [{computed.comp.newcombe95[0].toFixed(1)},{" "}
                {computed.comp.newcombe95[1].toFixed(1)}] pp
              </span>
              ).
              {computed.mix && (
                <>
                  {" "}
                  Channel mix shift accounts for{" "}
                  <span className="mono">{computed.mix.mixExplainedPp.toFixed(1)} pp</span>,
                  leaving{" "}
                  <span className="mono">{computed.mix.residualPp.toFixed(1)} pp</span>{" "}
                  unexplained within segments.
                </>
              )}
            </p>
          )}

          <div className="fw-cta-row">
            <a
              href="/investigation/main-orchestrated"
              className="fw-btn fw-btn-primary"
              onClick={go("/investigation/main-orchestrated")}
            >
              Explore the recorded investigation
            </a>
            <a
              href="/live"
              className="fw-btn fw-btn-secondary"
              onClick={go("/live")}
            >
              Operator: run live
            </a>
            <a
              href="/evaluations"
              className="fw-btn fw-btn-secondary"
              onClick={go("/evaluations")}
            >
              Inspect evaluation results
            </a>
          </div>
        </div>

        <div>
          {computed ? (
            <WeeklyTrendChart
              rows={computed.weeklyRows}
              coverageText={computed.coverage}
            />
          ) : (
            <div className="fw-card" aria-busy="true">
              <p className="mono" style={{ margin: 0 }}>
                Computing weekly cohorts from seeded Kestrel pack…
              </p>
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="fw-how-heading">
        <p className="fw-eyebrow">How an investigation works</p>
        <h2 id="fw-how-heading" className="fw-h2">
          Built to be challenged, not trusted on faith
        </h2>
        <div className="fw-steps-grid">
          <article className="fw-card">
            <span className="fw-step-num">01</span>
            <h3 className="fw-h3">Inspect the evidence graph</h3>
            <p style={{ margin: 0, color: "var(--fg-2)", fontSize: "0.92rem" }}>
              Follow how hypotheses, deterministic queries, competing explanations, and
              contradictions connect. Scrub through the actual recorded agent execution
              event by event.
            </p>
          </article>
          <article className="fw-card">
            <span className="fw-step-num">02</span>
            <h3 className="fw-h3">Verify every number deterministically</h3>
            <p style={{ margin: 0, color: "var(--fg-2)", fontSize: "0.92rem" }}>
              An independent verifier checks evidence IDs, numeric grounding, causal verb
              discipline, stale exports, and prompt-injection resistance before any
              recommendation can proceed.
            </p>
          </article>
          <article className="fw-card">
            <span className="fw-step-num">03</span>
            <h3 className="fw-h3">Challenge assumptions live</h3>
            <p style={{ margin: 0, color: "var(--fg-2)", fontSize: "0.92rem" }}>
              Drop a data source, disable signup deduplication, or change the completion
              window. Fieldwork re-runs the real queries client-side and updates every
              verdict and recommendation posture.
            </p>
          </article>
        </div>
      </section>
    </main>
  )
}
