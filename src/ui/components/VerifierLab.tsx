import { useEffect, useState } from "react"
import type { Observation } from "@/domain/schemas"
import { loadRecordedRun } from "@/ui/lib/data-loader"
import { verifyNumbersAgainstObservations } from "@/verify/claims"

export function VerifierLab() {
  const [observation, setObservation] = useState<Observation>()
  const [unavailable, setUnavailable] = useState(false)
  const [claim, setClaim] = useState("")
  const [result, setResult] = useState<ReturnType<typeof verifyNumbersAgainstObservations>>()

  useEffect(() => {
    let active = true
    loadRecordedRun("main-orchestrated").then((record) => {
      if (!active) return
      const source = record.observations.find((item) => item.id === "obs-t5-canary")
      if (source?.comparison) setObservation(source)
      else setUnavailable(true)
    }).catch(() => { if (active) setUnavailable(true) })
    return () => { active = false }
  }, [])

  const comparison = observation?.comparison
  if (!observation || !comparison) {
    if (!unavailable) return null
    return <p className="fw-callout fw-callout-warn">The verifier lab could not load the recorded rollout comparison.</p>
  }

  const check = (candidate: string) => {
    setResult(verifyNumbersAgainstObservations(candidate, [observation]))
  }

  const magnitude = Math.abs(comparison.diffPp).toFixed(1)
  const examples = [
    { label: "Correct decline", text: `Exposed accounts completed ${magnitude} pp lower than unexposed accounts.` },
    { label: "Reverse the direction", text: `Exposed accounts completed ${magnitude} pp higher than unexposed accounts.` },
    { label: "Reverse the groups", text: `Unexposed accounts completed ${magnitude} pp lower than exposed accounts.` },
    { label: "Swap the units", text: `The exposed completion rate was ${magnitude}%.` },
    { label: "Change the denominator", text: `Exposed completion was ${(comparison.rateB * 100).toFixed(1)}% (${comparison.numeratorB}/${comparison.denominatorA}).` },
    { label: "Pair with other arm", text: `Exposed completion was ${(comparison.rateB * 100).toFixed(1)}% (${comparison.numeratorA}/${comparison.denominatorA}).` },
    { label: "Assign other arm", text: `Exposed completion was ${(comparison.rateA * 100).toFixed(1)}% (${comparison.numeratorA}/${comparison.denominatorA}).` },
  ]

  return (
    <section className="fw-verifier-lab fw-card-flat" aria-labelledby="fw-verifier-title">
      <p className="fw-eyebrow">Try the current verifier · no model call</p>
      <h2 id="fw-verifier-title" className="fw-h2">Make one number lie</h2>
      <p>Choose a claim about the recorded Entra comparison. The check runs on the cited observation, not on the confidence of the wording.</p>
      <p className="fw-lab-reference">
        <strong>Recorded:</strong> Exposed {(comparison.rateB * 100).toFixed(1)}% ({comparison.numeratorB}/{comparison.denominatorB}) ·
        Unexposed {(comparison.rateA * 100).toFixed(1)}% ({comparison.numeratorA}/{comparison.denominatorA}) ·
        Change {comparison.diffPp.toFixed(1).replace("-", "−")} pp.
      </p>
      <div className="fw-lab-examples" aria-label="Example claims">
        {examples.map((example) => (
          <button key={example.label} type="button"
            className="fw-btn fw-btn-secondary fw-btn-sm"
            onClick={() => { setClaim(example.text); check(example.text) }}>
            {example.label}
          </button>
        ))}
      </div>
      <form className="fw-lab-form" onSubmit={(event) => { event.preventDefault(); check(claim) }}>
        <div>
          <label htmlFor="fw-lab-claim">Claim to check</label>
          <textarea id="fw-lab-claim" className="fw-textarea" rows={2} maxLength={360}
            value={claim} placeholder="Use a rate (%), a change (pp), or a fraction."
            onChange={(event) => { setClaim(event.target.value); setResult(undefined) }} />
        </div>
        <button type="submit" className="fw-btn fw-btn-primary fw-btn-sm" disabled={!claim.trim()}>
          Check the claim
        </button>
      </form>
      <div className={`fw-lab-result ${result?.checked ? result.passed ? "fw-lab-pass" : "fw-lab-fail" : ""}`} role="status">
        {result?.checked ? result.passed
          ? <><strong>Matches the cited numbers.</strong> This is a numeric check, not verification of the entire sentence.</>
          : <><strong>Not supported by this observation.</strong> Check: {result.unmatched.join(", ")}.</>
          : result ? "No checkable number found. Use a rate like 22.9%, a change like −42.0 pp, or a fraction like 8/35."
            : "Choose an example or enter a numeric claim to see the result."}
      </div>
    </section>
  )
}
