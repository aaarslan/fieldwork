export class BudgetExceededError extends Error {
  override name = "BudgetExceededError"
}

export class CancelledRunError extends Error {
  override name = "CancelledRunError"
}

export interface RunBudgetConfig {
  maxToolCalls: number
  maxTurnsPerAgent: number
  wallClockMs: number
  failFirstRunQueryCalls?: number
  signal?: AbortSignal
}

export const DEFAULT_BUDGET: RunBudgetConfig = {
  maxToolCalls: 40,
  maxTurnsPerAgent: 10,
  wallClockMs: 150_000,
  failFirstRunQueryCalls: 0,
}

export class RunBudgetController {
  readonly config: RunBudgetConfig
  readonly startedAtMs: number
  toolCalls = 0
  runQueryAttempts = 0
  limitReached = false
  cancelled = false
  limitReason: string | null = null

  constructor(config: Partial<RunBudgetConfig> = {}, nowMs = Date.now()) {
    this.config = { ...DEFAULT_BUDGET, ...config }
    this.startedAtMs = nowMs
  }

  checkBeforeAction(nowMs = Date.now()): void {
    if (this.config.signal?.aborted) {
      this.cancelled = true
      throw new CancelledRunError("Run aborted by caller signal.")
    }
    if (nowMs - this.startedAtMs > this.config.wallClockMs) {
      this.limitReached = true
      this.limitReason = `Wall-clock budget (${this.config.wallClockMs}ms) exceeded.`
      throw new BudgetExceededError(this.limitReason)
    }
  }

  consumeToolCall(toolName: string, nowMs = Date.now()): void {
    this.checkBeforeAction(nowMs)
    if (this.toolCalls >= this.config.maxToolCalls) {
      this.limitReached = true
      this.limitReason = `Tool-call budget (${this.config.maxToolCalls}) exhausted before ${toolName}.`
      throw new BudgetExceededError(this.limitReason)
    }
    this.toolCalls += 1
  }

  shouldInjectQueryFailure(): boolean {
    const cap = this.config.failFirstRunQueryCalls ?? 0
    if (cap <= 0) return false
    this.runQueryAttempts += 1
    return this.runQueryAttempts <= cap
  }
}
