import { useEffect, useMemo, useRef, useState } from "react"
import {
  InvestigationRecordSchema,
  type AgentEvent,
  type InvestigationRecord,
} from "@/domain/schemas"
import { buildInvestigationGraph } from "@/graph/build"
import { EvidenceInspector } from "@/ui/components/EvidenceInspector"
import { GraphCanvas } from "@/ui/components/GraphCanvas"
import { TraceSwimlaneChart } from "@/ui/components/Charts"
import { navigate } from "@/ui/lib/router"

const DEFAULT_LIVE_QUESTION =
  "Onboarding completion fell after v4.18. What changed, which customers were affected, and what should we do next?"

export function LivePage() {
  const [liveConfigured, setLiveConfigured] = useState<boolean | null>(null)
  const [token, setToken] = useState("")
  const [question, setQuestion] = useState(DEFAULT_LIVE_QUESTION)
  const [system, setSystem] = useState<"orchestrated" | "baseline">("orchestrated")
  const [status, setStatus] = useState<
    "idle" | "running" | "completed" | "cancelled" | "error"
  >("idle")
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [events, setEvents] = useState<AgentEvent[]>([])
  const [record, setRecord] = useState<InvestigationRecord | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [decisionApprovals, setDecisionApprovals] = useState<
    Record<string, { state: "pending" | "approved" | "held"; note: string }>
  >({})

  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    fetch("/api/health")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { liveConfigured?: boolean } | null) => {
        setLiveConfigured(Boolean(data?.liveConfigured))
      })
      .catch(() => setLiveConfigured(false))
  }, [])

  const graph = useMemo(
    () => (record ? buildInvestigationGraph(record) : null),
    [record]
  )

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)
    setEvents([])
    setRecord(null)
    setSelectedNodeId(null)
    setStatus("running")

    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch("/api/live/runs", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
        },
        body: JSON.stringify({
          variant: "main",
          question: question.trim(),
          system,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
          code?: string
        }
        setStatus("error")
        setErrorMessage(
          body.error ?? `Live run rejected by server (HTTP ${res.status}).`
        )
        return
      }

      const reader = res.body?.getReader()
      if (!reader) {
        setStatus("error")
        setErrorMessage("Streaming response body unavailable.")
        return
      }

      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) {
          if (!line.trim()) continue
          const msg = JSON.parse(line) as {
            type: "event" | "record" | "error"
            event?: AgentEvent
            record?: InvestigationRecord
            error?: string
          }
          if (msg.type === "event" && msg.event) {
            setEvents((prev) => [...prev, msg.event!])
          } else if (msg.type === "record" && msg.record) {
            const parsedRec = InvestigationRecordSchema.safeParse(msg.record)
            if (!parsedRec.success) {
              setStatus("error")
              setErrorMessage("Received malformed investigation record from stream.")
              return
            }
            setRecord(parsedRec.data)
            setStatus(
              parsedRec.data.trace.status === "cancelled"
                ? "cancelled"
                : "completed"
            )
          } else if (msg.type === "error") {
            setStatus("error")
            setErrorMessage(msg.error ?? "Server error during live execution.")
          }
        }
      }
    } catch (err) {
      if (controller.signal.aborted) {
        setStatus("cancelled")
        setErrorMessage("Live investigation cancelled by operator.")
      } else {
        setStatus("error")
        setErrorMessage(
          err instanceof Error ? err.message : "Network error while streaming live run."
        )
      }
    } finally {
      abortRef.current = null
    }
  }

  const handleCancel = () => {
    abortRef.current?.abort()
  }

  return (
    <main className="fw-page">
      <p className="fw-eyebrow">Protected Operator Execution</p>
      <h1 className="fw-h1">Run a live investigation</h1>
      <p className="fw-lead">
        Authorized operators can execute the full OpenAI Agents SDK workflow against the
        bundled Kestrel dataset with streamed NDJSON trace events, bounded tool budgets,
        and live cancellation. API keys remain strictly server-side.
      </p>

      {liveConfigured === null && <p role="status">Checking operator availability…</p>}
      {liveConfigured === false && (
        <div className="fw-callout fw-callout-warn" role="status" style={{ marginBottom: 18 }}>
          <strong>Preview mode (public replay only):</strong> Live model execution is
          intentionally not configured on this public deployment (<code>POST /api/live/runs</code>{" "}
          returns HTTP 503). To run live investigations locally, configure{" "}
          <code>OPENAI_API_KEY</code> and <code>FIELDWORK_OPERATOR_TOKEN_SHA256</code> in{" "}
          <code>.dev.vars</code> and start <code>pnpm dev:worker</code>.{" "}
          <a
            href="/investigation/main-orchestrated"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
              e.preventDefault()
              navigate("/investigation/main-orchestrated")
            }}
          >
            Open the recorded investigation
          </a>
          .
        </div>
      )}

      {liveConfigured === true && <form onSubmit={handleStart} className="fw-card" style={{ maxWidth: 780, marginBottom: 20 }}>
        <div style={{ display: "grid", gap: 14 }}>
          <div>
            <label htmlFor="fw-live-token" className="mono" style={{ display: "block", fontSize: "0.76rem", fontWeight: 700, marginBottom: 4 }}>
              OPERATOR BEARER TOKEN (HELD IN MEMORY ONLY · NEVER PERSISTED)
            </label>
            <input
              id="fw-live-token"
              type="password"
              className="fw-input mono"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Enter local operator token"
              autoComplete="off"
            />
          </div>

          <div>
            <label htmlFor="fw-live-question" className="mono" style={{ display: "block", fontSize: "0.76rem", fontWeight: 700, marginBottom: 4 }}>
              INVESTIGATION QUESTION (MAX 500 CHARS)
            </label>
            <textarea
              id="fw-live-question"
              className="fw-textarea"
              rows={3}
              maxLength={500}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="fw-live-system" className="mono" style={{ display: "block", fontSize: "0.76rem", fontWeight: 700, marginBottom: 4 }}>
              EXECUTION ARCHITECTURE
            </label>
            <select
              id="fw-live-system"
              className="fw-select"
              value={system}
              onChange={(e) =>
                setSystem(e.target.value as "orchestrated" | "baseline")
              }
            >
              <option value="orchestrated">
                Orchestrated (Coordinator → Parallel Investigators → Challenger → Synthesis → Verifier)
              </option>
              <option value="baseline">
                Single-Agent Baseline (same model, same 40-tool budget, same verifier)
              </option>
            </select>
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="submit"
              className="fw-btn fw-btn-primary"
              disabled={status === "running"}
            >
              {status === "running" ? "Running investigation…" : "Start live investigation"}
            </button>
            {status === "running" && (
              <button
                type="button"
                className="fw-btn fw-btn-secondary"
                onClick={handleCancel}
              >
                Cancel run
              </button>
            )}
            <span className="mono" style={{ fontSize: "0.8rem", color: "var(--fg-2)" }}>
              Status: {status} · Events streamed: {events.length}
            </span>
          </div>
        </div>
      </form>}

      {errorMessage && (
        <div className="fw-callout fw-callout-danger" role="alert" style={{ maxWidth: 780, marginBottom: 18 }}>
          {errorMessage}
        </div>
      )}

      {events.length > 0 && (
        <section style={{ marginBottom: 20 }}>
          <TraceSwimlaneChart
            events={events}
            activeSeq={events.at(-1)?.seq ?? 0}
            onSelectSeq={() => {}}
          />
        </section>
      )}

      {record && graph && (
        <section className="fw-live-result-grid">
          <GraphCanvas
            graph={graph}
            playbackSeq={9999}
            isPlaying={false}
            selectedNodeId={selectedNodeId}
            searchQuery=""
            typeFilter="all"
            onSelectNode={setSelectedNodeId}
          />
          <EvidenceInspector
            record={record}
            selectedNode={graph.nodes.find((n) => n.id === selectedNodeId) ?? null}
            excludedSources={new Set()}
            decisionApprovals={decisionApprovals}
            onRecordDecision={(id, st, note) =>
              setDecisionApprovals((p) => ({ ...p, [id]: { state: st, note } }))
            }
            onSelectNode={setSelectedNodeId}
          />
        </section>
      )}
    </main>
  )
}
