import { useEffect, useState } from "react"
import type { EvalReport } from "@/domain/schemas"
import { VerifierLab } from "@/ui/components/VerifierLab"
import { loadEvalReport } from "@/ui/lib/data-loader"

export function EvaluationsPage() {
  const [report, setReport] = useState<EvalReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    loadEvalReport()
      .then((r) => {
        if (active) {
          setReport(r)
          setError(null)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Failed to load evaluation report."
          )
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [])

  const orchestrated = report?.results.filter((r) => r.system === "orchestrated") ?? []
  const baseline = report?.results.filter((r) => r.system === "baseline") ?? []

  const summarize = (rows: EvalReport["results"]) => {
    const passed = rows.filter((r) => r.allPassed).length
    const totalChecks = rows.reduce((a, r) => a + r.checks.length, 0)
    const passedChecks = rows.reduce(
      (a, r) => a + r.checks.filter((c) => c.passed).length,
      0
    )
    const avgMs =
      rows.length > 0
        ? Math.round(rows.reduce((a, r) => a + r.durationMs, 0) / rows.length)
        : 0
    const measured = rows.filter((r) => r.status === "completed" && r.usage.totalTokens > 0)
    const avgTokens = measured.length
      ? Math.round(measured.reduce((sum, r) => sum + r.usage.totalTokens, 0) / measured.length)
      : null
    return { passed, total: rows.length, passedChecks, totalChecks, avgMs, avgTokens, measured: measured.length }
  }

  const orchStats = summarize(orchestrated)
  const baseStats = summarize(baseline)
  const failedRuns = report?.results.filter((r) => !r.allPassed) ?? []
  const modelOrBudgetFailures = failedRuns.filter((run) =>
    run.checks.some((c) => !c.passed && c.checkId !== "mix-shift-classification")
  )
  const historicalRuleFailures = failedRuns.filter((run) =>
    run.checks.some((c) => !c.passed && c.checkId === "mix-shift-classification")
  )

  return (
    <main className="fw-page">
      <p className="fw-eyebrow">Evaluation Suite · Binary Deterministic Graders</p>
      <h1 className="fw-h1">Measured behavior, including failures</h1>
      <p className="fw-lead">
        Fieldwork evaluates both a 5-stage orchestrated workflow and a single-agent
        baseline on identical seeded datasets, tool budgets, and binary verification
        checks. Small-sample fixture results are reported directly without extrapolating
        general model accuracy.
      </p>

      <VerifierLab />

      {loading && (
        <div className="fw-card" aria-busy="true">
          <p className="mono" style={{ margin: 0 }}>
            Loading evaluation report…
          </p>
        </div>
      )}

      {error && (
        <div className="fw-callout fw-callout-danger" role="alert" style={{ marginBottom: 18 }}>
          <strong>Error loading evaluation report:</strong> {error}
        </div>
      )}

      {!loading && !error && !report && (
        <div className="fw-callout fw-callout-warn">
          No live evaluation report has been generated yet. Run{" "}
          <code className="mono">pnpm evals</code> locally with{" "}
          <code className="mono">OPENAI_API_KEY</code> to generate{" "}
          <code className="mono">public/data/evals.json</code>.
        </div>
      )}

      {report && (
        <>
          <div className="fw-steps-grid" style={{ marginBottom: 24 }}>
            <div className="fw-card">
              <p className="fw-eyebrow">Orchestrated (5 stages)</p>
              <h2 className="fw-h2 mono">
                {orchStats.passed}/{orchStats.total} runs passed all checks
              </h2>
              <p className="mono" style={{ margin: 0, fontSize: "0.82rem", color: "var(--fg-2)" }}>
                Checks: {orchStats.passedChecks}/{orchStats.totalChecks} · Avg latency:{" "}
                {(orchStats.avgMs / 1000).toFixed(1)}s · Avg tokens (completed only):{" "}
                {orchStats.avgTokens?.toLocaleString() ?? "Not recorded"} (n={orchStats.measured})
              </p>
            </div>
            <div className="fw-card">
              <p className="fw-eyebrow">Single-Agent Baseline</p>
              <h2 className="fw-h2 mono">
                {baseStats.passed}/{baseStats.total} runs passed all checks
              </h2>
              <p className="mono" style={{ margin: 0, fontSize: "0.82rem", color: "var(--fg-2)" }}>
                Checks: {baseStats.passedChecks}/{baseStats.totalChecks} · Avg latency:{" "}
                {(baseStats.avgMs / 1000).toFixed(1)}s · Avg tokens (completed only):{" "}
                {baseStats.avgTokens?.toLocaleString() ?? "Not recorded"} (n={baseStats.measured})
              </p>
            </div>
            <div className="fw-card">
              <p className="fw-eyebrow">Configuration & Cost Note</p>
              <p className="mono" style={{ margin: "0 0 6px", fontSize: "0.82rem" }}>
                Model: {report.model} · Effort: {report.reasoningEffort}
              </p>
              <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--fg-2)" }}>
                {report.pricingNote}
              </p>
            </div>
          </div>

          <section className="fw-card-flat" style={{ marginBottom: 24 }}>
            <p className="fw-eyebrow">How to read the result</p>
            <h2 className="fw-h2">The difference was finishing the investigation</h2>
            <p>Three baseline runs exhausted the normal tool budget before synthesis. That accounts for the three-run gap in overall passes. The orchestrated workflow took longer on average. Neither result establishes a general accuracy or cost advantage.</p>
            <p>Aborted runs reported no token totals. They are not zero-cost runs and are excluded from token averages.</p>
            <details id="duplicates">
              <summary>Inspect the shared failure: the aggregate hid the affected cohort</summary>
              <p>In the duplicates fixture, channel and plan adjustment left a −2.0 percentage-point overall residual, below the old 2.5-point cutoff. But 32.4% of Entra accounts exposed to the rollout completed onboarding versus 70.7% of unexposed accounts: a −38.3-point difference (95% interval: −55.6 to −16.1).</p>
              <p>The earlier rule treated the mix shift as sufficient in all four runs. The current rule checks for a supported cohort-specific release effect before granting full support to the mix explanation. The table below preserves the original runs and grades, not a rerun under the new rule.</p>
            </details>
          </section>

          {failedRuns.length > 0 && (
            <section className="fw-card-flat" style={{ marginBottom: 24 }}>
              <p className="fw-eyebrow">Demonstrated Failures ({failedRuns.length} archived runs)</p>
              <h2 className="fw-h2">Cases where a run failed one or more binary checks</h2>

              {modelOrBudgetFailures.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <h3 className="fw-h3">
                    Model &amp; budget failures ({modelOrBudgetFailures.length})
                  </h3>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {modelOrBudgetFailures.map((run) => (
                      <div key={run.runId} className="fw-callout fw-callout-danger">
                        <div className="mono" style={{ fontWeight: 700 }}>
                          {run.caseId} · {run.system} · rep {run.repetition} · status={run.status} ({run.toolCalls} tool calls)
                        </div>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: "0.84rem" }}>
                          {run.checks
                            .filter((c) => !c.passed && c.checkId !== "mix-shift-classification")
                            .map((c) => (
                              <li key={c.checkId}>
                                <strong>{c.label}:</strong> {c.detail}
                              </li>
                            ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {historicalRuleFailures.length > 0 && (
                <div>
                  <h3 className="fw-h3">
                    Historical verifier threshold misses ({historicalRuleFailures.length}, fixed in current verifier)
                  </h3>
                  <p style={{ margin: "0 0 10px", fontSize: "0.86rem", color: "var(--fg-2)" }}>
                    Preserved from the original November 22 archive before the deterministic mix-shift rule was updated to cross-check supported cohort-specific rollout effects.
                  </p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {historicalRuleFailures.map((run) => (
                      <div key={`${run.runId}-rule`} className="fw-callout fw-callout-warn">
                        <div className="mono" style={{ fontWeight: 700 }}>
                          {run.caseId} · {run.system} · rep {run.repetition} · status={run.status} ({run.toolCalls} tool calls)
                        </div>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: "0.84rem" }}>
                          {run.checks
                            .filter((c) => !c.passed && c.checkId === "mix-shift-classification")
                            .map((c) => (
                              <li key={c.checkId}>
                                <strong>{c.label}:</strong> {c.detail}
                              </li>
                            ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="fw-card-flat" style={{ marginBottom: 24 }}>
            <h2 className="fw-h2">Per-run evaluation ledger</h2>
            <div className="fw-table-wrap">
              <table className="fw-table">
                <thead>
                  <tr>
                    <th>Case</th>
                    <th>System</th>
                    <th>Rep</th>
                    <th>Status</th>
                    <th>Checks</th>
                    <th>Tool calls</th>
                    <th>Tokens</th>
                    <th>Latency</th>
                  </tr>
                </thead>
                <tbody>
                  {report.results.map((r) => {
                    const pCount = r.checks.filter((c) => c.passed).length
                    return (
                      <tr key={r.runId}>
                        <td className="mono">{r.caseId}</td>
                        <td className="mono">{r.system}</td>
                        <td className="mono">{r.repetition}</td>
                        <td>
                          <span
                            className={`fw-badge fw-badge-${
                              r.allPassed ? "supported" : "contradicted"
                            }`}
                          >
                            {r.allPassed ? "pass" : "fail"} ({r.status})
                          </span>
                        </td>
                        <td className="mono">
                          {pCount}/{r.checks.length}
                        </td>
                        <td className="mono">{r.toolCalls}</td>
                        <td className="mono">{r.usage.totalTokens > 0 ? r.usage.totalTokens.toLocaleString() : "Not recorded"}</td>
                        <td className="mono">{(r.durationMs / 1000).toFixed(1)}s</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="fw-card-flat">
            <h2 className="fw-h2">Documented limitations</h2>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {report.limitations.map((lim, i) => (
                <li key={i} style={{ marginBottom: 6 }}>
                  {lim}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </main>
  )
}
