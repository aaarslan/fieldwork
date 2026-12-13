# Fieldwork Architecture

Fieldwork turns an ambiguous operational question into an inspectable, evidence-backed investigation graph.

## Data and Execution Flow

```mermaid
flowchart LR
  DataPack["Seeded Data Pack (Kestrel B2B SaaS)"] --> Tools["Read-only Query & Context Tools"]
  Skills["Domain Investigation Skills"] --> Agents["OpenAI Agents SDK Orchestration"]
  Tools --> Agents
  Agents --> Assembler["Structured Run Assembler"]
  Assembler --> Verifier["Deterministic Verifier (Rules, Numbers, Language, Injection)"]
  Verifier --> Record["Immutable Investigation Record"]
  Record --> UI["React Flow Evidence Canvas & Narrative UI"]
  DataPack --> Recompute["Deterministic Counterfactual Recompute"]
  Recompute --> Verifier
```

## Trust and Execution Boundaries

1. **Public exploration mode (default / preview):**
   - Runs entirely against committed recorded runs and bundled deterministic data packs.
   - Zero live model calls, zero API credentials, zero external writes.
   - Counterfactual controls (removing sources, changing deduplication or attribution windows, switching primary explanation) re-execute actual deterministic `QuerySpec` queries and deterministic verification rules client-side.

2. **Protected live investigation mode (`/live`, `POST /api/live/runs`):**
   - Server-side secrets only (`OPENAI_API_KEY` and `FIELDWORK_OPERATOR_TOKEN_SHA256` in `.dev.vars` locally, plus optional `OPENAI_MODEL`; omitted on public deployments so `/api/live/runs` returns `503`).
   - Constant-time bearer-token SHA-256 verification, IP rate limiting, bounded model turns/tool calls/wall clock, read-only tools, and `AbortSignal` / stream cancellation.
   - Retrieved support ticket bodies are wrapped as untrusted data and checked for instruction-following before and after synthesis.
   - External tracing (`setTracingDisabled(true)`) is disabled so synthetic records and operator prompts are not exported to external tracing backends.

## Visual Direction

Fieldwork uses its own standalone warm editorial-workbench visual system (sharing the same `Bricolage Grotesque Variable`, `Figtree Variable`, and `JetBrains Mono Variable` self-hosted font stack as `aaarslan.com`):
- Warm paper surfaces (`#fff8ec`, `#fffdf8`) and espresso ink (`#1c1613`) in light mode; roasted cocoa surfaces (`#17110d`, `#251c16`) and parchment (`#f4e9d8`) in dark mode.
- Queries, observation IDs, and metrics set in `JetBrains Mono Variable` (`font-variant-ligatures: none`, `tabular-nums`).
- Crisp `1.5px` ink rules and hard-offset shadows rather than glossy gradients or decorative glow effects.
- Signal yellow (`#ffe45c`) reserved for selected paths, active focus rings, and highlighted evidence chains; semantic teal (`#1f6466` / `#93ddde`) for supported/verified states and rust (`#8a3418` / `#f3aa8d`) for contradictions, holds, and excluded sources.
