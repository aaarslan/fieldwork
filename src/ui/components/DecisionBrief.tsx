import type { InvestigationRecord } from "@/domain/schemas"

interface DecisionBriefProps {
  record: InvestigationRecord
  rolloutExcluded: boolean
  onToggleRollout: () => void
  onInspectCanary: (id: string) => void
}

export function DecisionBrief({
  record,
  rolloutExcluded,
  onToggleRollout,
  onInspectCanary,
}: DecisionBriefProps) {
  const recommendation = record.recommendations[0]
  const canary = record.observations.find((o) => o.testId === "T5" && o.comparison)
  const comparison = canary?.comparison

  return (
    <section className="fw-decision-brief" aria-labelledby="fw-brief-title">
      <div className="fw-brief-finding">
        <p className="fw-eyebrow">The decision</p>
        <h2 id="fw-brief-title" className="fw-h2">
          {recommendation?.strength === "withhold" || !recommendation
            ? "Hold for more evidence"
            : recommendation.title}
        </h2>
        <p role="status" aria-atomic="true">
          {rolloutExcluded
            ? "Recommendation withheld. The cohort drop alone cannot establish who was exposed."
            : recommendation?.strength === "withhold" || !recommendation
              ? "The available evidence does not support advancing this recommendation."
              : recommendation.title === "Prepare an Entra-only redirect fallback" && comparison
                ? "Check that the earlier redirect works for Entra accounts alone, then ask for operator approval. Don’t roll back the entire release."
                : recommendation.summary}
        </p>
      </div>
      <div className="fw-brief-proof">
        <p className="fw-eyebrow">Entra · 50% rollout</p>
        {comparison && canary ? (
          <>
            <dl className="fw-canary-pair">
              {[
                { label: comparison.labelB, rate: comparison.rateB, n: comparison.numeratorB, total: comparison.denominatorB },
                { label: comparison.labelA, rate: comparison.rateA, n: comparison.numeratorA, total: comparison.denominatorA },
              ].map(({ label, rate, n, total }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{(rate * 100).toFixed(1)}% <small>{n}/{total}</small></dd>
                  <div className="fw-canary-track" aria-hidden="true">
                    <span style={{ width: `${rate * 100}%` }} />
                  </div>
                </div>
              ))}
            </dl>
            <button type="button" className="fw-proof-link" onClick={() => onInspectCanary(canary.id)}>
              Inspect this comparison
            </button>
          </>
        ) : <p className="fw-brief-unavailable">Rollout comparison unavailable.</p>}
      </div>
      <div className="fw-brief-action">
        <p className="fw-eyebrow">Challenge the decision</p>
        <button
          type="button"
          className="fw-btn fw-btn-primary"
          onClick={onToggleRollout}
        >
          {rolloutExcluded ? "Restore rollout evidence" : "Remove rollout evidence"}
        </button>
        <p>Recalculates locally. The recorded run stays intact.</p>
      </div>
    </section>
  )
}
