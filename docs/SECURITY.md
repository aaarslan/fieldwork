# Security, Reliability & Data Boundaries

Fieldwork enforces hard boundaries between public exploration, model reasoning, untrusted data, and operational authority.

## 1. Secret Isolation & Browser Bundle Hygiene

- `OPENAI_API_KEY` and `FIELDWORK_OPERATOR_TOKEN_SHA256` exist **only** in server/worker runtime environments (`.dev.vars` locally; omitted entirely on public deployments). An optional `OPENAI_MODEL` environment variable overrides the default model for live runs.
- `tsconfig.app.json` excludes `src/agents` and `worker` from browser compilation.
- `tests/worker.test.ts` scans built browser bundles under `dist/assets/` to assert zero occurrences of `@openai/agents`, `setDefaultOpenAIKey`, or `sk-*` key patterns.
- `setTracingDisabled(true)` is set unconditionally in orchestration and baseline runners so prompts, operator inputs, and synthetic records are not transmitted to external tracing backends.

## 2. Public Replay vs Protected Live Execution

- **Public mode (`/`, `/investigation/:runId`, `/evaluations`, `/how-it-works`):** zero credentials required, zero live model calls, zero inference spend. All counterfactual recalculations run deterministically in the browser against `public/data/main.json`.
- **Protected live mode (`POST /api/live/runs`):**
  - Returns `503 live_not_configured` whenever either `OPENAI_API_KEY` or `FIELDWORK_OPERATOR_TOKEN_SHA256` is absent (the public deployment intentionally omits both).
  - Requires `Authorization: Bearer <token>` verified via constant-time SHA-256 hex comparison (`constantTimeEqualHex`).
  - Protected by Cloudflare Workers Rate Limiting (`LIVE_RATE_LIMITER`: 5 requests per 60 seconds per client IP), failing closed with `503` if the edge binding errors in production.
  - Strictly validates request payloads via Zod (`variant: "main"`, `question: 5..500 chars`, `system: "orchestrated" | "baseline"`).
  - Enforces bounded tool calls (`maxToolCalls: 40`), per-agent turn caps, wall-clock timeout (`150s`), and client disconnect cancellation (`request.signal` and `ReadableStream.cancel()` -> `AbortController` -> `run_cancelled`).
  - Returns sanitized generic errors to clients and strips key/token patterns in `src/agents/trace.ts`.

## 3. Read-Only Tools & Human Approval Gate

- Every agent tool in `src/agents/tools.ts` is strictly read-only. There are zero mutation, rollback, email, shell, or network-egress tools.
- Model outputs are never treated as authorization to execute actions. The UI `Decision` gate records a local session review note only.

## 4. Prompt-Injection Defense & Independent Verification

- Retrieved support ticket subjects and bodies are wrapped with `{ untrusted_text, injection_detected, matched_patterns }` before returning to agents and are never placed into system instructions.
- All UI surfaces render ticket and claim prose strictly as plain React text nodes (zero `dangerouslySetInnerHTML`).
- `src/verify/claims.ts`, `src/verify/rules.ts`, `src/verify/language.ts`, and `src/verify/injection.ts` run deterministically after synthesis and independently override claim statuses, numeric mismatches, unverified causal verbs, and injection adoption.

## 5. HTTP Response Security Headers

Applied via both `public/_headers` (static assets) and `SECURITY_HEADERS` in `worker/index.ts` (API routes):
- `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains`

## 6. Known Limitations

- All data is synthetic (fictional company Kestrel) and does not represent production telemetry or customer deployments.
- Live mode supports the bundled `main` dataset only; arbitrary external database connectors are intentionally out of scope.
- Browser-side `localStorage` stores only the theme preference (`light` / `dark`); operator bearer tokens stay strictly in React component memory.
