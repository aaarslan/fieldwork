import { useState } from "react"
import type { InvestigationRecord, Observation } from "@/domain/schemas"

const STEPS = [
  { id: "obs-t1-post", label: "The drop", cohorts: ["Before release", "After release"], title: "Onboarding changed across the business", note: "This is the starting signal, not an explanation. The overall before-and-after comparison alone cannot distinguish a release problem from a change in who signed up." },
  { id: "obs-t3-mix", label: "The mix", cohorts: null, title: "Who signed up explains part of the decline", note: "Hold the old channel and plan proportions constant. The remaining change is what the shift in signup composition did not explain in this calculation." },
  { id: "obs-t5-canary", label: "The rollout", cohorts: ["Not exposed", "Exposed"], title: "Compare Entra users during the same week", note: "Comparing exposed and unexposed accounts during the same rollout window gives more direct release evidence than using the date of the release alone. It does not establish whether a fallback will work." },
  { id: "obs-t9-post", label: "The control", cohorts: ["Before release", "After release"], title: "Check a cohort outside the proposed mechanism", note: "Organic self-serve users who do not require single sign-on serve as a comparison. An interval that crosses zero is inconclusive, not proof that the cohort was unaffected." },
] as const

function formatPp(value: number) {
  return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(1)} pp`
}

function usable(observation: Observation | undefined) {
  return observation?.status === "ok" || observation?.status === "stale"
}

function stepValue(observation: Observation | undefined) {
  if (!usable(observation)) return "Unavailable"
  if (observation?.mixAdjusted) return formatPp(observation.mixAdjusted.mixExplainedPp)
  if (observation?.comparison) return formatPp(observation.comparison.diffPp)
  return "Not recorded"
}

export function EvidencePath({
  record,
  onInspect,
}: {
  record: InvestigationRecord
  onInspect: (id: string) => void
}) {
  const [selected, setSelected] = useState(0)
  const step = STEPS[selected]!
  const observations = STEPS.map(({ id }) => record.observations.find((item) => item.id === id))
  const observation = observations[selected]
  const comparison = usable(observation) ? observation?.comparison : null
  const mix = usable(observation) ? observation?.mixAdjusted : null

  return (
    <section className="fw-evidence-path" aria-labelledby="fw-path-title">
      <header className="fw-path-intro">
        <p className="fw-eyebrow">Evidence walk</p>
        <h2 id="fw-path-title" className="fw-h2">Why not roll back everything?</h2>
        <p>Four checks separate the signal, the competing explanation, and the case for a targeted response.</p>
      </header>
      <ol role="list" className="fw-path-steps" aria-label="Evidence checks">
        {STEPS.map((item, index) => (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={selected === index}
              aria-controls="fw-path-reading"
              onClick={() => setSelected(index)}
            >
              <span className="fw-path-index">{String(index + 1).padStart(2, "0")}</span>
              <span>{item.label}</span>
              <strong>{stepValue(observations[index])}</strong>
            </button>
          </li>
        ))}
      </ol>
      <div id="fw-path-reading" className="fw-path-reading">
        <div aria-live="polite">
          <h3 className="fw-h3">{step.title}</h3>
          {comparison ? (
            <p className="fw-path-result">
              {step.cohorts?.[0] ?? comparison.labelA}: <strong>{(comparison.rateA * 100).toFixed(1)}%</strong> ({comparison.numeratorA}/{comparison.denominatorA}){" · "}
              {step.cohorts?.[1] ?? comparison.labelB}: <strong>{(comparison.rateB * 100).toFixed(1)}%</strong> ({comparison.numeratorB}/{comparison.denominatorB}){" · "}
              95% interval: {formatPp(comparison.newcombe95[0])} to {formatPp(comparison.newcombe95[1])}
            </p>
          ) : mix ? (
            <p className="fw-path-result">
              <strong>{formatPp(mix.mixExplainedPp)}</strong> associated with the change in mix{" · "}
              <strong>{formatPp(mix.residualPp)}</strong> remaining after adjustment
            </p>
          ) : (
            <p className="fw-path-result">No result under the current evidence settings.</p>
          )}
          <p>{step.note}</p>
        </div>
        {observation && (
          <button type="button" className="fw-proof-link" onClick={() => onInspect(observation.id)}>
            Open in evidence inspector
          </button>
        )}
      </div>
    </section>
  )
}
