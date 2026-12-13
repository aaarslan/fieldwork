import type {
  HypothesisCategory,
  InvestigationRecord,
  SourceId,
} from "@/domain/schemas"
import type { CounterfactualOptions } from "@/verify/recompute"

interface ChallengePanelProps {
  baseRecord: InvestigationRecord
  activeRecord: InvestigationRecord
  cf: CounterfactualOptions
  onChange: (next: CounterfactualOptions) => void
  onReset: () => void
}

const SOURCE_LABELS: { id: SourceId; label: string; effect: string }[] = [
  {
    id: "events_accounts",
    label: "Product events & accounts",
    effect: "Required for funnel completion, cohort splits, and mix adjustment.",
  },
  {
    id: "deployments_flags",
    label: "Deployments & feature flags",
    effect: "Required for T5 50% rollout quasi-experiment and release timing.",
  },
  {
    id: "support_tickets",
    label: "Support tickets",
    effect: "Provides deterministic Entra SSO ticket corroboration (T7, T11).",
  },
]

const HYPOTHESIS_CHOICES: { value: "" | HypothesisCategory; label: string }[] = [
  { value: "", label: "No alternate check selected" },
  { value: "release_regression", label: "Check the Entra rollout" },
  { value: "mix_shift", label: "Check paid-social mix shift" },
  { value: "instrumentation_duplicate", label: "Check duplicate signups" },
  { value: "pricing_or_checklist_red_herring", label: "Check checklist and pricing" },
]

export function ChallengePanel({
  baseRecord,
  activeRecord,
  cf,
  onChange,
  onReset,
}: ChallengePanelProps) {
  const excluded = new Set(cf.excludedSources ?? [])
  const dedupOn = cf.assumptions?.dedupSignups ?? true
  const windowDays = cf.assumptions?.windowDays ?? 14
  const weeks = cf.comparisonWindowWeeks ?? 4
  const primaryHyp = cf.primaryHypothesisCategory ?? ""
  const alternateClaim = activeRecord.claims.find((claim) => claim.category === primaryHyp)

  const toggleSource = (id: SourceId) => {
    const next = new Set(excluded)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange({
      ...cf,
      excludedSources: Array.from(next),
    })
  }

  // Compute concrete diff summary between baseline and active counterfactual
  const diffSet = new Set<string>()
  for (const activeClaim of activeRecord.claims) {
    const baseClaim = baseRecord.claims.find((c) => c.id === activeClaim.id)
    if (baseClaim && baseClaim.status !== activeClaim.status) {
      diffSet.add(
        `${activeClaim.category.replaceAll("_", " ")}: ${baseClaim.status.replaceAll("_", " ")} → ${activeClaim.status.replaceAll("_", " ")}`
      )
    }
  }
  const baseRec = baseRecord.recommendations[0]
  const activeRec = activeRecord.recommendations[0]
  if (baseRec && activeRec && baseRec.strength !== activeRec.strength) {
    diffSet.add(
      `Recommendation posture: ${baseRec.strength.replaceAll("_", " ")} → ${activeRec.strength.replaceAll("_", " ")}`
    )
  }
  const baseT1 = baseRecord.observations.find((o) => o.id === "obs-t1-post")?.rows[0]
  const activeT1 = activeRecord.observations.find((o) => o.id === "obs-t1-post")?.rows[0]
  if (
    baseT1 &&
    activeT1 &&
    (baseT1.numerator !== activeT1.numerator ||
      baseT1.denominator !== activeT1.denominator)
  ) {
    diffSet.add(
      `T1 post completion: ${((baseT1.rate ?? 0) * 100).toFixed(1)}% (${baseT1.numerator}/${baseT1.denominator}) → ${((activeT1.rate ?? 0) * 100).toFixed(1)}% (${activeT1.numerator}/${activeT1.denominator})`
    )
  }
  const diffs = Array.from(diffSet)

  const assumptionsChanged = !dedupOn || windowDays !== 14 || weeks !== 4
  const hasChanges =
    excluded.size > 0 ||
    assumptionsChanged ||
    Boolean(primaryHyp)

  return (
    <section aria-label="Challenge conclusion with deterministic counterfactuals">
      {hasChanges && (
        <div className="fw-diff-banner" role="status" aria-live="polite" style={{ marginBottom: 14 }}>
          <div>
            <strong>Counterfactual recalculation active:</strong>{" "}
            {diffs.length > 0
              ? diffs.join(" · ")
              : "Observations recalculated under modified assumptions."}
          </div>
          <button
            type="button"
            className="fw-btn fw-btn-secondary fw-btn-sm"
            onClick={onReset}
          >
            Reset counterfactuals
          </button>
        </div>
      )}

      <div className="fw-challenge-grid">
        <div className="fw-card-flat">
          <p className="fw-eyebrow">1 · Source availability</p>
          <h3 className="fw-h3">Remove an evidence source</h3>
          <p style={{ margin: "0 0 10px", fontSize: "0.86rem", color: "var(--fg-2)" }}>
            Removing a source re-executes every query without that dataset and re-runs deterministic verification rules.
          </p>
          {SOURCE_LABELS.map((src) => {
            const included = !excluded.has(src.id)
            return (
              <label key={src.id} className="fw-toggle-row" style={{ cursor: "pointer" }}>
                <div>
                  <div style={{ fontWeight: 700 }}>{src.label}</div>
                  <div style={{ fontSize: "0.78rem", color: "var(--fg-2)" }}>
                    {src.effect}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={included}
                  onChange={() => toggleSource(src.id)}
                  aria-label={`Include ${src.label}`}
                />
              </label>
            )
          })}
        </div>

        <div className="fw-card-flat" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <p className="fw-eyebrow">2 · Analytical assumptions</p>
            <h3 className="fw-h3">Change metric parameters</h3>
          </div>

          <label className="fw-toggle-row" style={{ cursor: "pointer" }}>
            <div>
              <div style={{ fontWeight: 700 }}>Deduplicate signup_completed by account_id</div>
              <div style={{ fontSize: "0.78rem", color: "var(--fg-2)" }}>
                Turning this off exposes the raw SDK 4.18.0 retry-storm denominator inflation.
              </div>
            </div>
            <input
              type="checkbox"
              checked={dedupOn}
              onChange={(e) =>
                onChange({
                  ...cf,
                  assumptions: { ...cf.assumptions, dedupSignups: e.target.checked },
                })
              }
              aria-label="Deduplicate signup events by account"
            />
          </label>

          <div>
            <label htmlFor="fw-cf-window" className="mono" style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, marginBottom: 4 }}>
              COMPLETION WINDOW (DAYS)
            </label>
            <select
              id="fw-cf-window"
              className="fw-select"
              value={windowDays}
              onChange={(e) =>
                onChange({
                  ...cf,
                  assumptions: {
                    ...cf.assumptions,
                    windowDays: Number(e.target.value) as 7 | 14 | 21,
                  },
                })
              }
            >
              <option value={7}>7 days (stricter early completion)</option>
              <option value={14}>14 days (official metric definition)</option>
              <option value={21}>21 days (extended tail)</option>
            </select>
          </div>

          <div>
            <label htmlFor="fw-cf-period" className="mono" style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, marginBottom: 4 }}>
              PRE / POST COMPARISON PERIOD
            </label>
            <select
              id="fw-cf-period"
              className="fw-select"
              value={weeks}
              onChange={(e) =>
                onChange({
                  ...cf,
                  comparisonWindowWeeks: Number(e.target.value) as 2 | 4,
                })
              }
            >
              <option value={4}>4 weeks before and after (default)</option>
              <option value={2}>2 weeks before and after</option>
            </select>
          </div>

          <div>
            <label htmlFor="fw-cf-primary" className="mono" style={{ display: "block", fontSize: "0.75rem", fontWeight: 700, marginBottom: 4 }}>
              CHECK A COMPETING EXPLANATION
            </label>
            <select
              id="fw-cf-primary"
              className="fw-select"
              value={primaryHyp}
              onChange={(e) =>
                onChange({
                  ...cf,
                  primaryHypothesisCategory: (e.target.value || null) as HypothesisCategory | null,
                })
              }
            >
              {HYPOTHESIS_CHOICES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {primaryHyp && (
        <section className="fw-card-flat" style={{ marginTop: 14 }}>
          <h3 className="fw-h3">Competing explanation</h3>
          <p>{alternateClaim?.verifierChecks.find((check) => check.rule === "deterministic-category-rule")?.detail ?? "No matching claim was recorded for this explanation."}</p>
          <p>Checking a different explanation does not change what evidence the recorded recommendation requires.</p>
        </section>
      )}

      <div className="fw-card-flat" style={{ marginTop: 14 }}>
        <h3 className="fw-h3">Recomputed claim verdicts</h3>
        {assumptionsChanged && (
          <p style={{ margin: "0 0 10px", fontSize: "0.84rem", color: "var(--fg-2)" }}>
            Recorded claim prose reflects the baseline 14-day / 4-week deduplicated run.
            Verdicts below are recomputed directly from the updated observations.
          </p>
        )}
        <div className="fw-table-wrap">
          <table className="fw-table">
            <thead>
              <tr>
                <th>Claim category</th>
                <th>Original verdict</th>
                <th>Counterfactual verdict</th>
                <th>Deterministic rule check</th>
              </tr>
            </thead>
            <tbody>
              {activeRecord.claims.map((c) => {
                const orig = baseRecord.claims.find((b) => b.id === c.id)
                const ruleCheck = c.verifierChecks.find(
                  (ch) => ch.rule === "deterministic-category-rule"
                )
                const blockingCheck = c.verifierChecks.find(
                  (ch) =>
                    !ch.passed &&
                    (ch.rule === "cited-sources-available" ||
                      ch.rule === "has-evidence-ids" ||
                      ch.rule === "numbers-grounded")
                )
                const detail = blockingCheck
                  ? `${blockingCheck.detail} ${ruleCheck?.detail ?? ""}`.trim()
                  : (ruleCheck?.detail ?? "-")
                return (
                  <tr key={c.id}>
                    <td className="mono">{c.category.replaceAll("_", " ")}</td>
                    <td>
                      <span className={`fw-badge fw-badge-${orig?.status ?? "neutral"}`}>
                        {(orig?.status ?? "n/a").replaceAll("_", " ")}
                      </span>
                    </td>
                    <td>
                      <span className={`fw-badge fw-badge-${c.status}`}>
                        {c.status.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td style={{ fontSize: "0.8rem" }}>{detail}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
