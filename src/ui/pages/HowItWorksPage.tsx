export function HowItWorksPage() {
  return (
    <main className="fw-page">
      <p className="fw-eyebrow">Architecture & Engineering Design</p>
      <h1 className="fw-h1">How Fieldwork separates model reasoning from verified facts</h1>
      <p className="fw-lead">
        Operations teams rarely fail because they lack another chat summary. They fail
        when an aggregate chart hides a real software regression inside a marketing mix
        shift, and nobody can audit how the answer was reached.
      </p>

      <div style={{ display: "grid", gap: 18, maxWidth: 920 }}>
        <section className="fw-card-flat">
          <h2 className="fw-h2">1. Plain-language problem first</h2>
          <p style={{ margin: 0 }}>
            Kestrel (a fictional B2B SaaS company) ships release <code>v4.18.0</code> alongside a
            paid-social campaign, a brief client SDK retry bug, an internal QA testing
            spike, and cosmetic pricing/checklist updates. Aggregate onboarding completion
            drops sharply. Reading the headline number, or blaming the first correlate, leads
            to the wrong operational call.
          </p>
        </section>

        <section className="fw-card-flat">
          <h2 className="fw-h2">2. Discoverable context instead of raw data dumps</h2>
          <p style={{ margin: 0 }}>
            Rather than stuffing thousands of raw rows into a prompt, agents discover
            dataset contracts, join caveats (including non-unique <code>company_name</code>{" "}
            traps), freshness dates, official metric formulas, and four reusable Markdown
            investigation skills through read-only tools. Every query compiles to a
            validated <code>QuerySpec</code> and returns a citable{" "}
            <code>computed_observation</code> with Wilson and Newcombe 95% intervals.
          </p>
        </section>

        <section className="fw-card-flat">
          <h2 className="fw-h2">3. Bounded multi-stage orchestration</h2>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              <strong>Coordinator:</strong> inspects dataset freshness and metric contracts,
              records falsifiable competing hypotheses, and splits work cleanly.
            </li>
            <li>
              <strong>Parallel investigators:</strong> Product Data Investigator (funnel,
              cohorts, mix standardization, canary bucket) and Operational Evidence
              Investigator (deployments, feature flags, deterministic ticket rates, join
              audits) run concurrently via <code>Promise.all</code> over disjoint tool
              subsets.
            </li>
            <li>
              <strong>Independent Challenger:</strong> tests alternative explanations and
              unaffected control cohorts (e.g., non-SSO organic self-serve) to rule out
              coincidental changes.
            </li>
            <li>
              <strong>Synthesis & Independent Deterministic Verifier:</strong> synthesis
              produces structured claims citing <code>obs-*</code> IDs; deterministic code
              independently validates every citation, number, causal verb, stale source, and
              prompt-injection attempt. Its categorical verdicts are final.
            </li>
          </ol>
        </section>

        <section className="fw-card-flat">
          <h2 className="fw-h2">4. Security, replay, and counterfactual boundaries</h2>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            <li>
              <strong>Public exploration mode</strong> requires zero credentials and incurs
              zero inference cost. Counterfactual toggles re-execute the exact{" "}
              <code>QuerySpec</code> engine and deterministic verifier in the browser.
            </li>
            <li>
              <strong>Protected live mode</strong> runs behind a Cloudflare Worker with
              server-side secrets only, constant-time SHA-256 operator token verification,
              IP rate limiting, strict read-only tools, bounded tool/turn/time budgets, and{" "}
              <code>AbortSignal</code> cancellation.
            </li>
            <li>
              <strong>Untrusted content isolation:</strong> retrieved support ticket bodies
              are wrapped as untrusted data, scanned for prompt-injection directives, and
              never executed or granted tool authority.
            </li>
          </ul>
        </section>
      </div>
    </main>
  )
}
