import type { InvestigationRecord } from "@/domain/schemas"
import type { CounterfactualOptions } from "@/verify/recompute"
import { ChallengePanel } from "./ChallengePanel"

interface NarrativeViewProps {
  baseRecord: InvestigationRecord
  activeRecord: InvestigationRecord
  cf: CounterfactualOptions
  onChangeCf: (next: CounterfactualOptions) => void
  onResetCf: () => void
  onOpenCanvas?: () => void
  onSelectNode: (nodeId: string) => void
  decisionApprovals: Record<string, { state: "pending" | "approved" | "held"; note: string }>
  onRecordDecision: (
    decisionId: string,
    state: "approved" | "held",
    note: string
  ) => void
}

export function NarrativeView({
  baseRecord,
  activeRecord,
  cf,
  onChangeCf,
  onResetCf,
  onOpenCanvas,
  onSelectNode,
  decisionApprovals,
  onRecordDecision,
}: NarrativeViewProps) {
  const t1Comp = activeRecord.observations.find((o) => o.id === "obs-t1-post")?.comparison
  const t3Mix = activeRecord.observations.find((o) => o.id === "obs-t3-mix")?.mixAdjusted
  const t4Comp = activeRecord.observations.find((o) => o.id === "obs-t4-post")?.comparison
  const t5Comp = activeRecord.observations.find((o) => o.id === "obs-t5-canary")?.comparison
  const primaryRec = activeRecord.recommendations[0]
  const primaryDec = activeRecord.decisions[0]

  return (
    <div className="fw-narrative">
      <section className="fw-card-flat">
        <p className="fw-eyebrow">1 · Operational Question</p>
        <h2 className="fw-h2">{activeRecord.questionNode.question}</h2>
        <p style={{ margin: "0 0 10px", color: "var(--fg-2)" }}>
          Investigated as of <span className="mono">{activeRecord.request.asOf.slice(0, 10)}</span> against
          synthetic Kestrel pack <code className="mono">{activeRecord.packSha256.slice(0, 12)}</code>.
        </p>
        {onOpenCanvas && (
          <button
            type="button"
            className="fw-btn fw-btn-secondary fw-btn-sm"
            onClick={onOpenCanvas}
          >
            Open interactive evidence canvas
          </button>
        )}
      </section>

      <section className="fw-card-flat">
        <p className="fw-eyebrow">2 · What Changed</p>
        {t1Comp ? (
          <p style={{ margin: "0 0 8px" }}>
            Aggregate onboarding completion shifted from{" "}
            <strong className="mono">
              {(t1Comp.rateA * 100).toFixed(1)}% ({t1Comp.numeratorA}/{t1Comp.denominatorA})
            </strong>{" "}
            pre-release to{" "}
            <strong className="mono">
              {(t1Comp.rateB * 100).toFixed(1)}% ({t1Comp.numeratorB}/{t1Comp.denominatorB})
            </strong>{" "}
            post-release (<strong className="mono">{t1Comp.diffPp.toFixed(1)} pp</strong>, 95% Newcombe CI{" "}
            <span className="mono">
              [{t1Comp.newcombe95[0].toFixed(1)}, {t1Comp.newcombe95[1].toFixed(1)}] pp
            </span>
            ).
          </p>
        ) : (
          <p className="fw-callout fw-callout-danger">
            Aggregate comparison unavailable under current source exclusions.
          </p>
        )}
        {t3Mix && (
          <p style={{ margin: 0, color: "var(--fg-2)" }}>
            Direct channel × plan standardization shows acquisition mix shift accounts for{" "}
            <strong className="mono">{t3Mix.mixExplainedPp.toFixed(1)} pp</strong>, leaving{" "}
            <strong className="mono">{t3Mix.residualPp.toFixed(1)} pp</strong> inside existing customer segments.
          </p>
        )}
      </section>

      <section className="fw-card-flat">
        <p className="fw-eyebrow">3 · Who Was Affected</p>
        {t4Comp && t5Comp ? (
          <p style={{ margin: 0 }}>
            The within-segment decline concentrates in Microsoft Entra SSO accounts:{" "}
            <strong className="mono">
              {(t4Comp.rateA * 100).toFixed(1)}% → {(t4Comp.rateB * 100).toFixed(1)}% ({t4Comp.diffPp.toFixed(1)} pp)
            </strong>
            . During the Sep 15–21 50% canary rollout of <code>auth.sso_redirect_v2</code>, concurrent exposed Entra accounts completed at{" "}
            <strong className="mono">
              {(t5Comp.rateB * 100).toFixed(1)}% ({t5Comp.numeratorB}/{t5Comp.denominatorB})
            </strong>{" "}
            versus unexposed Entra accounts at{" "}
            <strong className="mono">
              {(t5Comp.rateA * 100).toFixed(1)}% ({t5Comp.numeratorA}/{t5Comp.denominatorA})
            </strong>{" "}
            (<strong className="mono">{t5Comp.diffPp.toFixed(1)} pp</strong>, 95% CI{" "}
            <span className="mono">
              [{t5Comp.newcombe95[0].toFixed(1)}, {t5Comp.newcombe95[1].toFixed(1)}] pp
            </span>
            ).
          </p>
        ) : (
          <p className="fw-callout fw-callout-warn">
            Quasi-experimental flag attribution (T5) is unavailable under current source exclusions; segment attribution cannot be verified causally.
          </p>
        )}
      </section>

      <section className="fw-card-flat">
        <p className="fw-eyebrow">4 · Competing Explanations</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {activeRecord.claims.map((claim) => (
            <details key={claim.id} className="fw-callout" open={claim.status === "supported"}>
              <summary style={{ cursor: "pointer", fontWeight: 700, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className={`fw-badge fw-badge-${claim.status}`}>
                  {claim.status.replaceAll("_", " ")}
                </span>
                <span>{claim.category.replaceAll("_", " ")}</span>
              </summary>
              <p style={{ margin: "8px 0" }}>{claim.verifiedText}</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {claim.evidenceIds.map((eid) => (
                  <button
                    key={eid}
                    type="button"
                    className="fw-btn fw-btn-secondary fw-btn-sm mono"
                    onClick={() => onSelectNode(eid)}
                  >
                    Inspect {eid}
                  </button>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>

      <section className="fw-card-flat">
        <p className="fw-eyebrow">5 · What Remains Uncertain</p>
        {activeRecord.unresolvedQuestions.length > 0 ? (
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {activeRecord.unresolvedQuestions.map((q, i) => (
              <li key={i} style={{ marginBottom: 6 }}>
                {q}
              </li>
            ))}
          </ul>
        ) : (
          <p style={{ margin: 0, color: "var(--fg-2)" }}>
            No unresolved questions recorded.
          </p>
        )}
      </section>

      {primaryRec && (
        <section className="fw-card-flat">
          <p className="fw-eyebrow">{primaryRec.strength === "withhold" ? "6 · Withheld proposal" : "6 · Recommendation & Decision Needed"}</p>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
            <h3 className="fw-h3" style={{ margin: 0 }}>
              {primaryRec.title}
            </h3>
            <span className={`fw-badge fw-badge-${primaryRec.strength}`}>
              {primaryRec.strength.replaceAll("_", " ")}
            </span>
          </div>
          <p style={{ margin: "0 0 10px" }}>{primaryRec.summary}</p>
          <ul style={{ margin: "0 0 12px", paddingLeft: 18 }}>
            {primaryRec.nextSteps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
          {primaryDec && (
            <div className="fw-callout fw-callout-warn">
              <strong>{primaryRec.strength === "withhold" ? "Approval unavailable:" : "Human operator gate:"}</strong>{" "}
              {primaryRec.strength === "withhold" ? "The proposal does not have sufficient evidence." : primaryDec.prompt}
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="fw-btn fw-btn-primary fw-btn-sm"
                  disabled={primaryRec.strength === "withhold"}
                  onClick={() => onRecordDecision(primaryDec.id, "approved", "Approved via narrative review.")}
                >
                  {primaryDec.actionLabel}
                </button>
                <button
                  type="button"
                  className="fw-btn fw-btn-secondary fw-btn-sm"
                  onClick={() => onRecordDecision(primaryDec.id, "held", "Held via narrative review.")}
                >
                  Hold for follow-up
                </button>
              </div>
              {decisionApprovals[primaryDec.id] && (
                <p className="mono" style={{ margin: "8px 0 0", fontSize: "0.78rem" }}>
                  Local review state: {decisionApprovals[primaryDec.id]!.state} (no external mutation executed)
                </p>
              )}
            </div>
          )}
        </section>
      )}

      <section className="fw-card-flat">
        <p className="fw-eyebrow">7 · Challenge the Conclusion</p>
        <ChallengePanel
          baseRecord={baseRecord}
          activeRecord={activeRecord}
          cf={cf}
          onChange={onChangeCf}
          onReset={onResetCf}
        />
      </section>
    </div>
  )
}
