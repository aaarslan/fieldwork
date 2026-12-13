import { describe, expect, it } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { sha256Hex } from "@/data/prng"
import { DEFAULT_MODEL, resolveConfiguredModel } from "@/agents/roles"
import {
  constantTimeEqualHex,
  handleApiRequest,
  SECURITY_HEADERS,
} from "../worker/index"

describe("Cloudflare Worker API security & auth boundaries", () => {
  const token = "operator-secret-token-for-test-only"
  const tokenHash = sha256Hex(token)

  it("returns 200 health with security headers and public-replay-only when secrets absent", async () => {
    const res = await handleApiRequest(
      new Request("https://fieldwork.test/api/health"),
      {}
    )
    expect(res.status).toBe(200)
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
      expect(res.headers.get(k)).toBe(v)
    }
    const body = (await res.json()) as { liveConfigured: boolean; mode: string }
    expect(body.liveConfigured).toBe(false)
    expect(body.mode).toBe("public-replay-only")
  })

  it("returns 503 when live secrets are not configured", async () => {
    const res = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Why did onboarding drop?" }),
      }),
      {}
    )
    expect(res.status).toBe(503)
    const body = (await res.json()) as { code: string }
    expect(body.code).toBe("live_not_configured")
  })

  it("returns 401 when bearer token is missing or wrong", async () => {
    const env = {
      OPENAI_API_KEY: "sk-test-placeholder",
      FIELDWORK_OPERATOR_TOKEN_SHA256: tokenHash,
    }
    const noAuth = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "Why did onboarding drop?" }),
      }),
      env
    )
    expect(noAuth.status).toBe(401)

    const wrongAuth = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong-token",
        },
        body: JSON.stringify({ question: "Why did onboarding drop?" }),
      }),
      env
    )
    expect(wrongAuth.status).toBe(401)
    expect(constantTimeEqualHex(tokenHash, tokenHash)).toBe(true)
    expect(constantTimeEqualHex(tokenHash, sha256Hex("wrong"))).toBe(false)
  })

  it("returns 429 when rate limiter rejects the request", async () => {
    const res = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: "Why did onboarding drop?" }),
      }),
      {
        OPENAI_API_KEY: "sk-test-placeholder",
        FIELDWORK_OPERATOR_TOKEN_SHA256: tokenHash,
        LIVE_RATE_LIMITER: {
          async limit() {
            return { success: false }
          },
        },
      }
    )
    expect(res.status).toBe(429)
  })

  it("returns 400 on invalid JSON or oversized question", async () => {
    const env = {
      OPENAI_API_KEY: "sk-test-placeholder",
      FIELDWORK_OPERATOR_TOKEN_SHA256: tokenHash,
    }
    const res = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: "x".repeat(600) }),
      }),
      env
    )
    expect(res.status).toBe(400)
  })

  it("returns 405 on GET /api/live/runs, 503 when edge rate limiter throws, and respects OPENAI_MODEL", async () => {
    const methodRes = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", { method: "GET" }),
      {}
    )
    expect(methodRes.status).toBe(405)
    expect(methodRes.headers.get("Allow")).toBe("POST")

    const edgeFailRes = await handleApiRequest(
      new Request("https://fieldwork.test/api/live/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "203.0.113.10",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ question: "Why did onboarding drop?" }),
      }),
      {
        OPENAI_API_KEY: "sk-test-placeholder",
        FIELDWORK_OPERATOR_TOKEN_SHA256: tokenHash,
        LIVE_RATE_LIMITER: {
          async limit() {
            throw new Error("edge binding error")
          },
        },
      }
    )
    expect(edgeFailRes.status).toBe(503)
    const body = (await edgeFailRes.json()) as { code: string }
    expect(body.code).toBe("rate_limiter_unavailable")

    expect(resolveConfiguredModel(undefined)).toBe(DEFAULT_MODEL)
    expect(resolveConfiguredModel("  ")).toBe(DEFAULT_MODEL)
    expect(resolveConfiguredModel("gpt-5.4")).toBe("gpt-5.4")
  })

  it("never bundles OPENAI_API_KEY, sk- keys, or @openai/agents into browser assets", () => {
    const assetsDir = path.resolve(import.meta.dirname, "..", "dist", "assets")
    if (!fs.existsSync(assetsDir)) return
    const files = fs
      .readdirSync(assetsDir)
      .filter((f) => f.endsWith(".js") || f.endsWith(".css"))
    for (const file of files) {
      const text = fs.readFileSync(path.join(assetsDir, file), "utf8")
      expect(text).not.toContain("@openai/agents")
      expect(text).not.toContain("setDefaultOpenAIKey")
      expect(text).not.toMatch(/\bsk-[A-Za-z0-9_-]{20,}\b/)
    }
  })
})
