# Skill: Evidence-Backed Claims & Qualification Policy

## Objective
Produce structured conclusions where every claim references computed observation IDs, uses exact observed figures, separates certainty from open questions, and preserves human decision authority.

## Required Rules
1. **Mandatory provenance:** Every claim MUST cite at least one valid `obs-*` ID produced by a query or named test during the run.
2. **Exact numbers only:** Every percentage, percentage-point shift, or numerator/denominator fraction in claim prose must match the cited observation within 0.25 pp.
3. **No fabricated confidence scores:** Use categorical statuses only (`supported`, `partially_supported`, `not_supported`, `insufficient_evidence`, `contradicted`). Never output percentage confidence or "AI accuracy" claims.
4. **Distinguish competing explanations:** When mix shift explains part of a drop and a regression explains the rest, report mix shift as `partially_supported` (contributing factor, not sole cause) and clearly document unresolved questions (such as ambiguous small shifts in Okta).
5. **Human approval gate:** Frame operational mitigations (such as rolling back a feature flag) as recommendations requiring explicit human operator approval; never execute or claim to execute external mutations.
