import { useState } from "react"
import type {
  Claim,
  InvestigationRecord,
  Observation,
  SourceId,
} from "@/domain/schemas"
import type { GraphNodeData } from "@/graph/build"

interface EvidenceInspectorProps {
  record: InvestigationRecord
  selectedNode: GraphNodeData | null
  showFinalRecommendation?: boolean
  excludedSources: ReadonlySet<SourceId>
  decisionApprovals: Record<string, { state: "pending" | "approved" | "held"; note: string }>
  onRecordDecision: (
    decisionId: string,
    state: "approved" | "held",
    note: string
  ) => void
  onSelectNode: (nodeId: string) => void
  inspectorRef?: React.RefObject<HTMLElement | null>
}

export function EvidenceInspector({
  record,
  selectedNode,
  showFinalRecommendation = true,
  excludedSources,
  decisionApprovals,
  onRecordDecision,
  onSelectNode,
  inspectorRef,
}: EvidenceInspectorProps) {
  const [noteDraft, setNoteDraft] = useState("")

  if (!selectedNode) {
    const primaryRec = showFinalRecommendation ? record.recommendations[0] : null
    const primaryDec = showFinalRecommendation ? record.decisions[0] : null
    return (
      <aside
        ref={inspectorRef}
        className="fw-inspector"
        aria-label="Evidence inspector"
        tabIndex={-1}
      >
        <p className="fw-eyebrow">Evidence Inspector</p>
        <h3 className="fw-h3">Select any node on the canvas</h3>
        <p style={{ margin: 0, fontSize: "0.88rem", color: "var(--fg-2)" }}>
          Click a node or press Arrow keys to inspect its SQL-equivalent query,
          denominators, 95% Wilson intervals, source freshness, sample rows, and
          deterministic verification checks.
        </p>

        {primaryRec && (
          <div className="fw-card-flat" style={{ marginTop: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", marginBottom: 6 }}>
              <span className="mono" style={{ fontSize: "0.72rem", textTransform: "uppercase", color: "var(--fg-2)" }}>
                {primaryRec.strength === "withhold" ? "Withheld proposal" : "Current recommendation"}
              </span>
              <span className={`fw-badge fw-badge-${primaryRec.strength}`}>
                {primaryRec.strength.replaceAll("_", " ")}
              </span>
            </div>
            <h4 className="fw-h3">{primaryRec.title}</h4>
            <p style={{ margin: "0 0 10px", fontSize: "0.85rem", color: "var(--fg-2)" }}>
              {primaryRec.summary}
            </p>
            <button
              type="button"
              className="fw-btn fw-btn-secondary fw-btn-sm"
              onClick={() => onSelectNode(primaryRec.id)}
            >
              Highlight supporting chain
            </button>
          </div>
        )}

        {primaryDec && (
          <div className="fw-callout">
            <strong>{primaryRec?.strength === "withhold" ? "Approval unavailable:" : "Human decision required:"}</strong>{" "}
            {primaryRec?.strength === "withhold" ? "The proposal does not have sufficient evidence." : primaryDec.prompt}
            <div style={{ marginTop: 8 }}>
              <button
                type="button"
                className="fw-btn fw-btn-secondary fw-btn-sm"
                onClick={() => onSelectNode(primaryDec.id)}
              >
                Review approval gate
              </button>
            </div>
          </div>
        )}
      </aside>
    )
  }

  const obs: Observation | undefined =
    selectedNode.nodeType === "observation"
      ? record.observations.find((o) => o.id === selectedNode.entityId)
      : undefined
  const hyp =
    selectedNode.nodeType === "hypothesis"
      ? record.hypotheses.find((h) => h.id === selectedNode.entityId)
      : undefined
  const linkedClaims: Claim[] = hyp
    ? record.claims.filter(
        (c) => c.hypothesisId === hyp.id || c.category === hyp.category
      )
    : []
  const testExec =
    selectedNode.nodeType === "test"
      ? record.tests.find((t) => t.id === selectedNode.entityId)
      : undefined
  const sourceMeta =
    selectedNode.nodeType === "source"
      ? record.sources[selectedNode.entityId as SourceId]
      : undefined
  const contradiction =
    selectedNode.nodeType === "contradiction"
      ? record.contradictions.find((c) => c.id === selectedNode.entityId)
      : undefined
  const recommendation =
    selectedNode.nodeType === "recommendation"
      ? record.recommendations.find((r) => r.id === selectedNode.entityId)
      : undefined
  const decision =
    selectedNode.nodeType === "decision"
      ? record.decisions.find((d) => d.id === selectedNode.entityId)
      : undefined

  return (
    <aside
      ref={inspectorRef}
      className="fw-inspector"
      aria-label={`Evidence inspector: ${selectedNode.label}`}
      tabIndex={-1}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span className="fw-eyebrow" style={{ margin: 0 }}>
          {selectedNode.nodeType} · {selectedNode.id}
        </span>
        {selectedNode.status && (
          <span className={`fw-badge fw-badge-${selectedNode.status}`}>
            {String(selectedNode.status).replaceAll("_", " ")}
          </span>
        )}
      </div>

      <h3 className="fw-h3" style={{ margin: 0 }}>
        {selectedNode.label}
      </h3>
      <p style={{ margin: 0, fontSize: "0.86rem", color: "var(--fg-2)" }}>
        {selectedNode.subtitle}
      </p>

      {obs && (
        <>
          <div className="fw-callout">
            <div className="mono" style={{ fontSize: "0.74rem" }}>
              <strong>Kind:</strong> computed_observation (deterministic tool output)
            </div>
            <div className="mono" style={{ fontSize: "0.74rem", marginTop: 4 }}>
              <strong>Sources:</strong> {obs.sourceIds.join(", ")}
            </div>
            <div className="mono" style={{ fontSize: "0.74rem", marginTop: 4 }}>
              <strong>Pack SHA-256:</strong> {obs.packSha256.slice(0, 16)}…
            </div>
            {obs.freshnessNote && (
              <div style={{ fontSize: "0.8rem", marginTop: 6 }}>
                <strong>Freshness:</strong> {obs.freshnessNote}
              </div>
            )}
          </div>

          {obs.status === "unavailable" && (
            <div className="fw-callout fw-callout-danger">
              <strong>Unavailable:</strong> {obs.unavailableReason}
            </div>
          )}

          {obs.comparison && (
            <div className="fw-callout fw-callout-ok">
              <strong className="mono">
                Diff: {obs.comparison.diffPp >= 0 ? "+" : ""}
                {obs.comparison.diffPp.toFixed(1)} pp
              </strong>
              <div className="mono" style={{ fontSize: "0.76rem", marginTop: 4 }}>
                {obs.comparison.labelA}: {(obs.comparison.rateA * 100).toFixed(1)}% ({obs.comparison.numeratorA}/{obs.comparison.denominatorA})
              </div>
              <div className="mono" style={{ fontSize: "0.76rem" }}>
                {obs.comparison.labelB}: {(obs.comparison.rateB * 100).toFixed(1)}% ({obs.comparison.numeratorB}/{obs.comparison.denominatorB})
              </div>
              <div className="mono" style={{ fontSize: "0.76rem", marginTop: 2 }}>
                95% Newcombe CI: [{obs.comparison.newcombe95[0].toFixed(1)}, {obs.comparison.newcombe95[1].toFixed(1)}] pp
              </div>
            </div>
          )}

          {obs.mixAdjusted && (
            <div className="fw-callout fw-callout-warn">
              <strong className="mono">Direct standardization (channel × plan)</strong>
              <div className="mono" style={{ fontSize: "0.76rem", marginTop: 4 }}>
                Raw shift: {obs.mixAdjusted.rawDiffPp.toFixed(1)} pp · Mix explains:{" "}
                {obs.mixAdjusted.mixExplainedPp.toFixed(1)} pp · Within-segment residual:{" "}
                {obs.mixAdjusted.residualPp.toFixed(1)} pp
              </div>
            </div>
          )}

          {obs.rows.length > 0 && (
            <div className="fw-table-wrap">
              <table className="fw-table">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>n/N</th>
                    <th>Rate</th>
                    <th>95% Wilson</th>
                  </tr>
                </thead>
                <tbody>
                  {obs.rows.map((r) => (
                    <tr key={r.group}>
                      <td className="mono">{r.group}</td>
                      <td className="mono">
                        {r.numerator}/{r.denominator}
                      </td>
                      <td className="mono">
                        {r.rate !== null ? `${(r.rate * 100).toFixed(1)}%` : "—"}
                      </td>
                      <td className="mono">
                        {r.wilson95
                          ? `${(r.wilson95[0] * 100).toFixed(1)}–${(r.wilson95[1] * 100).toFixed(1)}%`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div>
            <p className="mono" style={{ margin: "0 0 6px", fontSize: "0.74rem", fontWeight: 700 }}>
              SQL EQUIVALENT (READ-ONLY)
            </p>
            <pre className="fw-code">{obs.sqlEquivalent}</pre>
          </div>

          <div>
            <p className="mono" style={{ margin: "0 0 6px", fontSize: "0.74rem", fontWeight: 700 }}>
              QUERY SPEC ASSUMPTIONS
            </p>
            <div className="mono" style={{ fontSize: "0.75rem", color: "var(--fg-2)" }}>
              dedupSignups={String(obs.query.assumptions.dedupSignups)} · excludeInternal=
              {String(obs.query.assumptions.excludeInternal)} · windowDays=
              {obs.query.assumptions.windowDays}d · mixAdjust=
              {String(obs.query.assumptions.mixAdjust)}
            </div>
          </div>

          {obs.sampleRows.length > 0 && (
            <details>
              <summary className="mono" style={{ fontSize: "0.76rem", cursor: "pointer", fontWeight: 700 }}>
                Sample source rows ({obs.sampleRows.length} shown)
              </summary>
              {obs.query.dataset === "support_tickets" && (
                <div className="fw-callout fw-callout-warn" style={{ marginTop: 8, fontSize: "0.78rem" }}>
                  <strong>Untrusted external content:</strong> Ticket subjects and bodies are rendered strictly as inert text and checked for prompt-injection attempts.
                </div>
              )}
              <div className="fw-table-wrap" style={{ marginTop: 8 }}>
                <table className="fw-table">
                  <thead>
                    <tr>
                      {Object.keys(obs.sampleRows[0]!).slice(0, 5).map((col) => (
                        <th key={col}>{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {obs.sampleRows.slice(0, 12).map((row, idx) => (
                      <tr key={idx}>
                        {Object.keys(obs.sampleRows[0]!).slice(0, 5).map((col) => (
                          <td key={col} className="mono" style={{ fontSize: "0.72rem" }}>
                            {String(row[col] ?? "null")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}

      {hyp && (
        <>
          <div className="fw-callout">
            <div className="mono" style={{ fontSize: "0.75rem" }}>
              <strong>Origin:</strong> Model-generated hypothesis ({hyp.authorAgent})
            </div>
            <div className="mono" style={{ fontSize: "0.75rem", marginTop: 4 }}>
              <strong>Category:</strong> {hyp.category}
            </div>
            {hyp.falsifiableTestIds.length > 0 && (
              <div className="mono" style={{ fontSize: "0.75rem", marginTop: 4 }}>
                <strong>Falsifiable tests:</strong> {hyp.falsifiableTestIds.join(", ")}
              </div>
            )}
          </div>

          {linkedClaims.map((claim) => (
            <div key={claim.id} className="fw-card-flat">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 6 }}>
                <span className="mono" style={{ fontSize: "0.72rem", fontWeight: 700 }}>
                  VERIFIED CLAIM · {claim.id}
                </span>
                <span className={`fw-badge fw-badge-${claim.status}`}>
                  {claim.status.replaceAll("_", " ")}
                </span>
              </div>
              <p style={{ margin: "0 0 8px", fontSize: "0.86rem" }}>
                {claim.verifiedText}
              </p>
              {claim.causalLanguageFlagged && (
                <div className="fw-callout fw-callout-warn" style={{ marginBottom: 8, fontSize: "0.78rem" }}>
                  <strong>Causal phrasing flagged:</strong> Original model text (“{claim.text}”) used causal verbs without supported quasi-experimental proof.
                </div>
              )}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                {claim.evidenceIds.map((eid) => (
                  <button
                    key={eid}
                    type="button"
                    className="fw-btn fw-btn-secondary fw-btn-sm mono"
                    onClick={() => onSelectNode(eid)}
                  >
                    {eid}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                {claim.verifierChecks.map((ch, idx) => (
                  <div
                    key={idx}
                    className={`fw-callout ${ch.passed ? "fw-callout-ok" : "fw-callout-danger"}`}
                    style={{ padding: "6px 8px", fontSize: "0.76rem" }}
                  >
                    <strong className="mono">
                      {ch.passed ? "PASS" : "FAIL"} · {ch.rule}:
                    </strong>{" "}
                    {ch.detail}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </>
      )}

      {testExec && (
        <>
          <div className="fw-callout">
            <strong className="mono">{testExec.testId}</strong> — {testExec.description}
          </div>
          <p style={{ margin: 0, fontSize: "0.86rem" }}>{testExec.outcomeSummary}</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {testExec.observationIds.map((oid) => (
              <button
                key={oid}
                type="button"
                className="fw-btn fw-btn-secondary fw-btn-sm mono"
                onClick={() => onSelectNode(oid)}
              >
                Inspect {oid}
              </button>
            ))}
          </div>
        </>
      )}

      {sourceMeta && (
        <div className="fw-callout">
          <div className="mono" style={{ fontSize: "0.76rem" }}>
            <strong>Owner:</strong> {sourceMeta.owner}
          </div>
          <div className="mono" style={{ fontSize: "0.76rem", marginTop: 4 }}>
            <strong>Datasets:</strong> {sourceMeta.datasets.join(", ")}
          </div>
          <div className="mono" style={{ fontSize: "0.76rem", marginTop: 4 }}>
            <strong>Coverage:</strong> {sourceMeta.coverageStart} .. {sourceMeta.coverageEnd}
          </div>
          <div className="mono" style={{ fontSize: "0.76rem", marginTop: 4 }}>
            <strong>Last refreshed:</strong> {sourceMeta.lastRefreshed}
          </div>
          <p style={{ margin: "8px 0 0", fontSize: "0.84rem" }}>
            {excludedSources.has(sourceMeta.id)
              ? "Currently EXCLUDED by active counterfactual toggle. Re-enable in Challenge tab or left rail."
              : sourceMeta.freshnessNote}
          </p>
        </div>
      )}

      {contradiction && (
        <div className="fw-callout fw-callout-danger">
          <p style={{ margin: "0 0 8px" }}>{contradiction.detail}</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {contradiction.observationIds.map((oid) => (
              <button
                key={oid}
                type="button"
                className="fw-btn fw-btn-secondary fw-btn-sm mono"
                onClick={() => onSelectNode(oid)}
              >
                Inspect {oid}
              </button>
            ))}
          </div>
        </div>
      )}

      {recommendation && (
        <>
          <div
            className={`fw-callout ${
              recommendation.strength === "proceed"
                ? "fw-callout-ok"
                : recommendation.strength === "withhold"
                  ? "fw-callout-danger"
                  : "fw-callout-warn"
            }`}
          >
            <strong>Posture: {recommendation.strength.replaceAll("_", " ")}</strong>
            <p style={{ margin: "6px 0 0" }}>{recommendation.summary}</p>
          </div>
          <div>
            <h4 className="fw-h3">{recommendation.strength === "withhold" ? "Proposed steps, not approved" : "Practical next steps"}</h4>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.86rem" }}>
              {recommendation.nextSteps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ul>
          </div>
          {recommendation.unresolvedQuestions.length > 0 && (
            <div>
              <h4 className="fw-h3">Unresolved questions</h4>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.86rem", color: "var(--fg-2)" }}>
                {recommendation.unresolvedQuestions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      {decision && (
        <div className="fw-card-flat">
          <p style={{ margin: "0 0 8px", fontSize: "0.86rem" }}>{decision.prompt}</p>
          <p className="mono" style={{ margin: "0 0 10px", fontSize: "0.75rem", color: "var(--fg-2)" }}>
            Safety boundary: recording approval here saves a local session review note only and executes zero external writes or flag mutations.
          </p>
          <label htmlFor="fw-decision-note" className="mono" style={{ display: "block", fontSize: "0.74rem", marginBottom: 4 }}>
            Operator review note (optional)
          </label>
          <input
            id="fw-decision-note"
            className="fw-input"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="e.g. Confirmed T5 Entra canary and ticket trace."
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="fw-btn fw-btn-primary fw-btn-sm"
              disabled={record.recommendations.find((r) => r.id === decision.recommendationId)?.strength === "withhold"}
              onClick={() => onRecordDecision(decision.id, "approved", noteDraft)}
            >
              {decision.actionLabel}
            </button>
            <button
              type="button"
              className="fw-btn fw-btn-secondary fw-btn-sm"
              onClick={() => onRecordDecision(decision.id, "held", noteDraft)}
            >
              Hold for more evidence
            </button>
          </div>
          {decisionApprovals[decision.id] && (
            <div className="fw-callout fw-callout-ok" style={{ marginTop: 10, fontSize: "0.8rem" }}>
              <strong>Local decision recorded:</strong>{" "}
              {decisionApprovals[decision.id]!.state}
              {decisionApprovals[decision.id]!.note
                ? ` — "${decisionApprovals[decision.id]!.note}"`
                : ""}
            </div>
          )}
        </div>
      )}
    </aside>
  )
}
