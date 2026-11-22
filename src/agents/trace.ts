import {
  AgentEventSchema,
  type AgentEvent,
  type AgentEventKind,
  type AgentUsage,
} from "@/domain/schemas"

const SECRET_RE = /(sk-[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._-]{10,})/gi

export function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]"
  if (typeof value === "string") {
    const cleaned = value.replace(SECRET_RE, "[REDACTED]")
    return cleaned.length > 600 ? `${cleaned.slice(0, 600)}…` : cleaned
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeValue(item, depth + 1))
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/api[_-]?key|authorization|token|secret/i.test(k)) {
        out[k] = "[REDACTED]"
      } else {
        out[k] = sanitizeValue(v, depth + 1)
      }
    }
    return out
  }
  return value
}

export class TraceCollector {
  readonly runId: string
  readonly startedAtMs: number
  readonly events: AgentEvent[] = []
  readonly onEvent?: (event: AgentEvent) => void
  readonly totalUsage: AgentUsage = {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  }
  private seq = 0

  constructor(
    runId: string,
    options?: { startedAtMs?: number; onEvent?: (event: AgentEvent) => void }
  ) {
    this.runId = runId
    this.startedAtMs = options?.startedAtMs ?? Date.now()
    this.onEvent = options?.onEvent
  }

  nextSeq(): number {
    return this.seq
  }

  addUsage(usage?: Partial<AgentUsage>): void {
    if (!usage) return
    this.totalUsage.requests += usage.requests ?? 0
    this.totalUsage.inputTokens += usage.inputTokens ?? 0
    this.totalUsage.outputTokens += usage.outputTokens ?? 0
    this.totalUsage.totalTokens += usage.totalTokens ?? 0
  }

  emit(params: {
    kind: AgentEventKind
    agent: string
    model: string
    payload: Record<string, unknown>
    usage?: AgentUsage
    nowMs?: number
  }): AgentEvent {
    const now = params.nowMs ?? Date.now()
    const event = AgentEventSchema.parse({
      runId: this.runId,
      seq: this.seq++,
      ts: new Date(now).toISOString(),
      elapsedMs: Math.max(0, now - this.startedAtMs),
      kind: params.kind,
      agent: params.agent,
      model: params.model,
      payload: sanitizeValue(params.payload) as Record<string, unknown>,
      ...(params.usage ? { usage: params.usage } : {}),
    })
    this.events.push(event)
    if (this.onEvent) {
      this.onEvent(event)
    }
    return event
  }
}
