import { z } from "zod"
import mainPackJson from "../data/packs/main.json"
import { sha256Hex } from "@/data/prng"
import { CompactPackSchema } from "@/domain/schemas"
import { runBaselineInvestigation } from "@/agents/baseline"
import { runOrchestratedInvestigation } from "@/agents/orchestrate"
import { resolveConfiguredModel } from "@/agents/roles"

export interface RateLimiterBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface AssetsBinding {
  fetch(request: Request): Promise<Response>
}

export interface WorkerEnv {
  OPENAI_API_KEY?: string
  OPENAI_MODEL?: string
  FIELDWORK_OPERATOR_TOKEN_SHA256?: string
  LIVE_RATE_LIMITER?: RateLimiterBinding
  ASSETS?: AssetsBinding
}

const LiveRunBodySchema = z
  .object({
    variant: z.literal("main").default("main"),
    question: z.string().trim().min(5).max(500),
    system: z.enum(["orchestrated", "baseline"]).default("orchestrated"),
  })
  .strict()

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase()
  const normB = b.trim().toLowerCase()
  const len = Math.max(normA.length, normB.length)
  let diff = normA.length ^ normB.length
  for (let i = 0; i < len; i++) {
    const ca = i < normA.length ? normA.charCodeAt(i) : 0
    const cb = i < normB.length ? normB.charCodeAt(i) : 0
    diff |= ca ^ cb
  }
  return diff === 0 && normA.length === 64
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  })
}

let cachedMainPack: ReturnType<typeof CompactPackSchema.parse> | null = null
function getMainPack() {
  if (!cachedMainPack) {
    cachedMainPack = CompactPackSchema.parse(mainPackJson)
  }
  return cachedMainPack
}

export async function handleApiRequest(
  request: Request,
  env: WorkerEnv
): Promise<Response> {
  const url = new URL(request.url)

  if (url.pathname === "/api/health" && request.method === "GET") {
    const liveConfigured = Boolean(
      env.OPENAI_API_KEY?.trim() && env.FIELDWORK_OPERATOR_TOKEN_SHA256?.trim()
    )
    return jsonResponse(
      {
        status: "ok",
        service: "fieldwork",
        liveConfigured,
        mode: liveConfigured ? "replay-and-live" : "public-replay-only",
      },
      200
    )
  }

  if (url.pathname === "/api/live/runs") {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405, {
        Allow: "POST",
      })
    }

    const apiKey = env.OPENAI_API_KEY?.trim()
    const expectedHash = env.FIELDWORK_OPERATOR_TOKEN_SHA256?.trim()
    if (!apiKey || !expectedHash) {
      return jsonResponse(
        {
          error:
            "Live investigation mode is not configured on this deployment. Public replay and counterfactual recomputation remain available without credentials.",
          code: "live_not_configured",
        },
        503
      )
    }

    // Rate limit per IP when binding is configured
    if (env.LIVE_RATE_LIMITER) {
      const ip =
        request.headers.get("CF-Connecting-IP") ??
        request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ??
        "local"
      try {
        const rate = await env.LIVE_RATE_LIMITER.limit({ key: `live:${ip}` })
        if (!rate.success) {
          return jsonResponse(
            {
              error: "Rate limit exceeded. Please wait before starting another live run.",
              code: "rate_limited",
            },
            429
          )
        }
      } catch (err) {
        if (request.headers.get("CF-Connecting-IP")) {
          console.error("Rate limiter unavailable on edge request:", err)
          return jsonResponse(
            {
              error: "Rate limiter temporarily unavailable. Please retry shortly.",
              code: "rate_limiter_unavailable",
            },
            503
          )
        }
        console.warn("Rate limiter unavailable in local environment:", err)
      }
    }

    const auth = request.headers.get("Authorization") ?? ""
    if (!auth.startsWith("Bearer ")) {
      return jsonResponse(
        { error: "Operator authorization token required.", code: "unauthorized" },
        401
      )
    }
    const token = auth.slice("Bearer ".length).trim()
    const tokenHash = sha256Hex(token)
    if (!constantTimeEqualHex(tokenHash, expectedHash)) {
      return jsonResponse(
        { error: "Invalid operator token.", code: "unauthorized" },
        401
      )
    }

    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return jsonResponse(
        { error: "Request body must be valid JSON.", code: "invalid_json" },
        400
      )
    }

    const parsed = LiveRunBodySchema.safeParse(rawBody)
    if (!parsed.success) {
      return jsonResponse(
        {
          error: "Invalid investigation request parameters.",
          code: "invalid_request",
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
        400
      )
    }

    const pack = getMainPack()
    const runId = `live-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const model = resolveConfiguredModel(env.OPENAI_MODEL)
    const encoder = new TextEncoder()
    const runAbort = new AbortController()
    const onRequestAbort = () => runAbort.abort()
    if (request.signal.aborted) {
      runAbort.abort()
    } else {
      request.signal.addEventListener("abort", onRequestAbort, { once: true })
    }

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const writeLine = (payload: Record<string, unknown>) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`))
          } catch {
            // Stream closed by client disconnect
          }
        }

        const runFn =
          parsed.data.system === "baseline"
            ? runBaselineInvestigation
            : runOrchestratedInvestigation

        void runFn({
          runId,
          request: {
            question: parsed.data.question,
            variant: parsed.data.variant,
            system: parsed.data.system,
            asOf: pack.asOf,
          },
          pack,
          apiKey,
          model,
          executionMode: "live-model",
          budget: {
            maxToolCalls: 40,
            maxTurnsPerAgent: 10,
            wallClockMs: 150_000,
            signal: runAbort.signal,
          },
          onEvent: (event) => {
            writeLine({ type: "event", event })
          },
        })
          .then((record) => {
            writeLine({ type: "record", record })
            try {
              controller.close()
            } catch {
              // already closed
            }
          })
          .catch((err) => {
            console.error("Live investigation error:", err)
            writeLine({
              type: "error",
              error: "Investigation execution failed safely on the server.",
            })
            try {
              controller.close()
            } catch {
              // already closed
            }
          })
          .finally(() => {
            request.signal.removeEventListener("abort", onRequestAbort)
          })
      },
      cancel() {
        runAbort.abort()
        request.signal.removeEventListener("abort", onRequestAbort)
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
        ...SECURITY_HEADERS,
      },
    })
  }

  return jsonResponse({ error: "API route not found." }, 404)
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(request, env)
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request)
    }
    return jsonResponse({ error: "Not found" }, 404)
  },
}
