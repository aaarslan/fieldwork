import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import type {
  CompactPack,
  InvestigationRecord,
  NodeType,
  SourceId,
} from "@/domain/schemas"
import { buildInvestigationGraph } from "@/graph/build"
import { recomputeRecord, type CounterfactualOptions } from "@/verify/recompute"
import { ChallengePanel } from "@/ui/components/ChallengePanel"
import {
  HypothesisMatrix,
  SegmentComparisonChart,
  TraceSwimlaneChart,
  WeeklyTrendChart,
} from "@/ui/components/Charts"
import { DecisionBrief } from "@/ui/components/DecisionBrief"
import { EvidencePath } from "@/ui/components/EvidencePath"
import { EvidenceInspector } from "@/ui/components/EvidenceInspector"
import { NarrativeView } from "@/ui/components/NarrativeView"
import { PlaybackBar } from "@/ui/components/PlaybackBar"
import {
  AVAILABLE_RUN_IDS,
  loadMainPack,
  loadRecordedRun,
} from "@/ui/lib/data-loader"
import {
  buildDeepLinkSearch,
  navigate,
  parseDeepLink,
  type WorkspaceTab,
} from "@/ui/lib/router"

const GraphCanvas = lazy(() => import("@/ui/components/GraphCanvas").then((module) => ({ default: module.GraphCanvas })))

interface WorkspacePageProps {
  runId: string
  search: string
}

const TABS: { id: WorkspaceTab; label: string }[] = [
  { id: "canvas", label: "Canvas" },
  { id: "narrative", label: "Narrative" },
  { id: "charts", label: "Charts" },
  { id: "trace", label: "Trace" },
  { id: "challenge", label: "Challenge" },
]

export function WorkspacePage({ runId, search }: WorkspacePageProps) {
  const initialDeep = useMemo(() => parseDeepLink(search), [search])
  const isNarrowDefault =
    typeof window !== "undefined" && window.innerWidth < 760

  const [pack, setPack] = useState<CompactPack | null>(null)
  const [baseRecord, setBaseRecord] = useState<InvestigationRecord | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    initialDeep.view ?? (isNarrowDefault ? "narrative" : "canvas")
  )
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialDeep.node
  )
  const [cf, setCounterfactual] = useState<CounterfactualOptions>(initialDeep.cf)
  const [playbackSeq, setPlaybackSeq] = useState<number>(initialDeep.t ?? 9999)
  const [isPlaying, setIsPlaying] = useState(false)
  const [speed, setSpeed] = useState<1 | 2 | 4>(2)
  const [searchQuery, setSearchQuery] = useState("")
  const [typeFilter, setTypeFilter] = useState<NodeType | "all">("all")
  const [graphMode, setGraphMode] = useState<"focused" | "full">("focused")
  const [decisionApprovals, setDecisionApprovals] = useState<
    Record<string, { state: "pending" | "approved" | "held"; note: string }>
  >({})

  const setCf: typeof setCounterfactual = (next) => {
    setDecisionApprovals({})
    setCounterfactual(next)
  }

  const inspectorRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([loadMainPack(), loadRecordedRun(runId)])
      .then(([loadedPack, loadedRun]) => {
        if (!active) return
        setError(null)
        setPack(loadedPack)
        setBaseRecord(loadedRun)
        const maxS = Math.max(
          0,
          ...loadedRun.trace.events.map((e) => e.seq),
          ...loadedRun.decisions.map((d) => d.introducedAtSeq)
        )
        setPlaybackSeq((prev) =>
          initialDeep.t !== null ? Math.min(initialDeep.t, maxS) : prev >= 9999 ? maxS : Math.min(prev, maxS)
        )
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load investigation."
          )
        }
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId])

  const activeRecord = useMemo(() => {
    if (!baseRecord || !pack) return baseRecord
    const hasCf =
      (cf.excludedSources && cf.excludedSources.length > 0) ||
      cf.assumptions?.dedupSignups === false ||
      (cf.assumptions?.windowDays !== undefined && cf.assumptions.windowDays !== 14) ||
      cf.comparisonWindowWeeks === 2 ||
      Boolean(cf.primaryHypothesisCategory)
    if (!hasCf) return baseRecord
    return recomputeRecord(baseRecord, pack, cf)
  }, [baseRecord, pack, cf])

  const excludedSet = useMemo(
    () => new Set<SourceId>(cf.excludedSources ?? []),
    [cf.excludedSources]
  )

  const fullGraph = useMemo(
    () =>
      activeRecord
        ? buildInvestigationGraph(activeRecord, excludedSet, { mode: "full" })
        : null,
    [activeRecord, excludedSet]
  )

  const graph = useMemo(
    () =>
      activeRecord
        ? buildInvestigationGraph(activeRecord, excludedSet, {
            mode:
              graphMode === "full" ||
              typeFilter === "test" ||
              searchQuery.trim().length > 0
                ? "full"
                : "focused",
          })
        : null,
    [activeRecord, excludedSet, graphMode, typeFilter, searchQuery]
  )

  const maxSeq = useMemo(() => {
    if (!activeRecord) return 0
    return Math.max(
      0,
      ...activeRecord.trace.events.map((e) => e.seq),
      ...activeRecord.decisions.map((d) => d.introducedAtSeq),
      ...activeRecord.recommendations.map((r) => r.introducedAtSeq)
    )
  }, [activeRecord])

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return
    const intervalMs = Math.round(450 / speed)
    const id = window.setInterval(() => {
      setPlaybackSeq((prev) => {
        if (prev >= maxSeq) {
          setIsPlaying(false)
          return maxSeq
        }
        return prev + 1
      })
    }, intervalMs)
    return () => window.clearInterval(id)
  }, [isPlaying, speed, maxSeq])

  // Sync deep-link URL cleanly
  useEffect(() => {
    if (!baseRecord) return
    const nextSearch = buildDeepLinkSearch({
      view: activeTab,
      node: selectedNodeId,
      t: playbackSeq < maxSeq ? playbackSeq : null,
      cf,
    })
    const nextUrl = `/investigation/${encodeURIComponent(runId)}${nextSearch}`
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState({}, "", nextUrl)
    }
  }, [runId, activeTab, selectedNodeId, playbackSeq, maxSeq, cf, baseRecord])

  if (error) {
    return (
      <main className="fw-page">
        <div className="fw-callout fw-callout-danger" role="alert">
          <strong>Error loading investigation:</strong> {error}
        </div>
      </main>
    )
  }

  if (!activeRecord || !baseRecord || !pack || !graph) {
    return (
      <main className="fw-page">
        <div className="fw-card" aria-busy="true">
          <p className="mono" style={{ margin: 0 }}>
            Loading investigation trace and seeded Kestrel dataset…
          </p>
        </div>
      </main>
    )
  }

  const inspectedNode =
    graph.nodes.find((n) => n.id === selectedNodeId) ??
    fullGraph?.nodes.find((n) => n.id === selectedNodeId)
  const selectedNode = inspectedNode && inspectedNode.introducedAtSeq <= playbackSeq
    ? inspectedNode
    : null

  const modeBadge =
    activeRecord.trace.executionMode === "recorded-model"
      ? `Recorded run · ${activeRecord.trace.modelConfig.defaultModel} · ${activeRecord.trace.startedAt.slice(0, 10)}`
      : activeRecord.trace.executionMode === "live-model"
        ? `Live run · ${activeRecord.trace.modelConfig.defaultModel}`
        : "Deterministic fixture · no model"

  const toggleSource = (srcId: SourceId) => {
    const next = new Set(excludedSet)
    if (next.has(srcId)) next.delete(srcId)
    else next.add(srcId)
    setCf((prev) => ({ ...prev, excludedSources: Array.from(next) }))
  }

  const handleRecordDecision = (
    decisionId: string,
    state: "approved" | "held",
    note: string
  ) => {
    const decision = activeRecord.decisions.find((d) => d.id === decisionId)
    const recommendation = activeRecord.recommendations.find((r) => r.id === decision?.recommendationId)
    if (!decision || (state === "approved" && (!recommendation || recommendation.strength === "withhold"))) return
    setDecisionApprovals((prev) => ({
      ...prev,
      [decisionId]: { state, note },
    }))
  }

  const inspectFinding = (id: string) => {
    setIsPlaying(false)
    setPlaybackSeq(maxSeq)
    setSelectedNodeId(id)
    setActiveTab("canvas")
    requestAnimationFrame(() => {
      inspectorRef.current?.focus()
      inspectorRef.current?.scrollIntoView({ block: "nearest" })
    })
  }

  const verificationEvent = baseRecord.trace.events.findLast((event) => event.kind === "verification")
  const recordedPostures = verificationEvent?.payload.recommendationStrengths
  const priorRecommendation = Array.isArray(recordedPostures)
    ? recordedPostures.find((entry) => entry?.id === baseRecord.recommendations[0]?.id)?.strength
    : undefined
  const replayPosture = baseRecord.recommendations[0]?.strength
  const hasVerifierRevision = typeof priorRecommendation === "string" && priorRecommendation !== replayPosture

  const weeklyObs = activeRecord.observations.find(
    (o) => o.id === "obs-t1-weekly"
  )
  const planPre = activeRecord.observations.find((o) => o.id === "obs-t2-pre")
  const planPost = activeRecord.observations.find((o) => o.id === "obs-t2-post")
  const idpPre = activeRecord.observations.find((o) => o.id === "obs-t4-pre")
  const idpPost = activeRecord.observations.find((o) => o.id === "obs-t4-post")

  return (
    <main className="fw-workspace-page">
      <header className="fw-ws-header">
        <div>
          <h1 className="fw-h2 fw-ws-question">
            {runId === "main-orchestrated" ? "Why did onboarding fall after v4.18?" : activeRecord.questionNode.question}
          </h1>
          <div className="fw-ws-meta">
            <span className="fw-badge fw-badge-neutral">{modeBadge}</span>
            <span
              className={`fw-badge fw-badge-${
                activeRecord.trace.status === "completed" ? "ok" : "stale"
              }`}
            >
              Trace: {activeRecord.trace.status}
            </span>
            <span className="mono" style={{ fontSize: "0.74rem", color: "var(--fg-2)" }}>
              {activeRecord.trace.totalToolCalls} tool calls ·{" "}
              {activeRecord.trace.totalUsage.totalTokens.toLocaleString()} tokens ·{" "}
              {(activeRecord.trace.durationMs / 1000).toFixed(1)}s
            </span>
          </div>
          {hasVerifierRevision && (
            <p className="fw-replay-note">
              Verdict rechecked offline.{" "}
              <button type="button" className="fw-proof-link" onClick={() => setActiveTab("trace")}>
                See what changed
              </button>
            </p>
          )}
        </div>
      </header>

      {activeRecord.trace.executionMode === "recorded-model" && runId === "main-orchestrated" && (activeTab === "canvas" || activeTab === "narrative") && (
        <DecisionBrief
          record={activeRecord}
          rolloutExcluded={excludedSet.has("deployments_flags")}
          onToggleRollout={() => toggleSource("deployments_flags")}
          onInspectCanary={inspectFinding}
        />
      )}

      {activeRecord.trace.executionMode === "recorded-model" && runId === "main-orchestrated" && (activeTab === "canvas" || activeTab === "narrative") && (
        <EvidencePath record={activeRecord} onInspect={inspectFinding} />
      )}

      <div className="fw-ws-controls">
        <label htmlFor="fw-run-select" className="sr-only">
          Select recorded run
        </label>
        <select
          id="fw-run-select"
          className="fw-select mono"
          style={{ width: "auto", fontSize: "0.8rem" }}
          value={runId}
          onChange={(e) => navigate(`/investigation/${e.target.value}`)}
        >
          {AVAILABLE_RUN_IDS.map((id) => (
            <option key={id} value={id}>
              Run: {id}
            </option>
          ))}
        </select>

        <div className="fw-tabs" role="tablist" aria-label="Workspace views">
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`fw-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              aria-controls={activeTab === tab.id ? `fw-panel-${tab.id}` : undefined}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => {
                const next = e.key === "ArrowRight" ? (index + 1) % TABS.length
                  : e.key === "ArrowLeft" ? (index + TABS.length - 1) % TABS.length
                    : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null
                if (next === null) return
                e.preventDefault()
                const nextTab = TABS[next]!.id
                setActiveTab(nextTab)
                document.getElementById(`fw-tab-${nextTab}`)?.focus()
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      <div className="fw-ws-panel" role="tabpanel" id={`fw-panel-${activeTab}`} aria-labelledby={`fw-tab-${activeTab}`}>
        {activeTab === "canvas" && (
          <>
            <div className="fw-ws-grid">
              <aside className="fw-rail" aria-label="Filters, hypotheses, and source controls">
                <div>
                  <p className="fw-eyebrow">Competing Hypotheses</p>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {activeRecord.hypotheses.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className="fw-card-flat"
                        style={{
                          textAlign: "left",
                          cursor: "pointer",
                          padding: "9px 10px",
                          borderColor:
                            selectedNodeId === h.id ? "var(--line)" : "var(--rule)",
                          background:
                            selectedNodeId === h.id ? "var(--hl)" : "var(--surface)",
                        }}
                        onClick={() => setSelectedNodeId(h.id)}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 6, marginBottom: 4 }}>
                          <span className="mono" style={{ fontSize: "0.68rem", color: "var(--fg-2)" }}>
                            {h.category.replaceAll("_", " ")}
                          </span>
                          <span className={`fw-badge fw-badge-${h.status}`} style={{ fontSize: "0.62rem" }}>
                            {h.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: "0.82rem" }}>
                          {h.title}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="fw-eyebrow">Filter Graph</p>
                  <label htmlFor="fw-graph-search" className="sr-only">
                    Search graph nodes
                  </label>
                  <input
                    id="fw-graph-search"
                    className="fw-input"
                    placeholder="Search nodes, obs IDs, SQL…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    style={{ marginBottom: 8 }}
                  />
                  <label htmlFor="fw-type-filter" className="sr-only">
                    Filter by node type
                  </label>
                  <select
                    id="fw-type-filter"
                    className="fw-select mono"
                    style={{ fontSize: "0.8rem" }}
                    value={typeFilter}
                    onChange={(e) =>
                      setTypeFilter(e.target.value as NodeType | "all")
                    }
                  >
                    <option value="all">All node types ({graph.nodes.length})</option>
                    <option value="question">Question</option>
                    <option value="source">Source</option>
                    <option value="hypothesis">Hypothesis</option>
                    <option value="test">Test</option>
                    <option value="observation">Observation</option>
                    <option value="contradiction">Contradiction</option>
                    <option value="recommendation">Recommendation</option>
                    <option value="decision">Decision</option>
                  </select>
                </div>

                <div>
                  <p className="fw-eyebrow">Quick Source Toggles</p>
                  {(Object.values(activeRecord.sources)).map((src) => (
                    <label key={src.id} className="fw-toggle-row" style={{ cursor: "pointer" }}>
                      <span style={{ fontSize: "0.8rem" }}>{src.label}</span>
                      <input
                        type="checkbox"
                        checked={!excludedSet.has(src.id)}
                        onChange={() => toggleSource(src.id)}
                        aria-label={`Toggle ${src.label}`}
                      />
                    </label>
                  ))}
                </div>
              </aside>

              <Suspense fallback={<div className="fw-canvas-shell" aria-busy="true">Opening the evidence canvas…</div>}>
                <GraphCanvas
                  graph={graph}
                  playbackSeq={playbackSeq}
                  isPlaying={isPlaying}
                  selectedNodeId={selectedNodeId}
                  searchQuery={searchQuery}
                  typeFilter={typeFilter}
                  graphMode={graphMode}
                  totalFullNodeCount={fullGraph?.nodes.length ?? graph.nodes.length}
                  onToggleGraphMode={() =>
                    setGraphMode((m) => (m === "focused" ? "full" : "focused"))
                  }
                  onSelectNode={setSelectedNodeId}
                  onFocusInspector={() => inspectorRef.current?.focus()}
                />
              </Suspense>

              <EvidenceInspector
                record={activeRecord}
                selectedNode={selectedNode}
                showFinalRecommendation={playbackSeq >= maxSeq}
                excludedSources={excludedSet}
                decisionApprovals={decisionApprovals}
                onRecordDecision={handleRecordDecision}
                onSelectNode={(id) => {
                  setSelectedNodeId(id)
                  setPlaybackSeq(maxSeq)
                }}
                inspectorRef={inspectorRef}
              />
            </div>

            <PlaybackBar
              events={activeRecord.trace.events}
              currentSeq={playbackSeq}
              maxSeq={maxSeq}
              isPlaying={isPlaying}
              speed={speed}
              onTogglePlay={() => {
                if (!isPlaying && playbackSeq >= maxSeq) {
                  setPlaybackSeq(0)
                }
                setIsPlaying((p) => !p)
              }}
              onStep={(delta) => {
                setIsPlaying(false)
                setPlaybackSeq((prev) =>
                  Math.max(0, Math.min(maxSeq, prev + delta))
                )
              }}
              onReplay={() => {
                setPlaybackSeq(0)
                setIsPlaying(true)
              }}
              onScrub={(seq) => {
                setIsPlaying(false)
                setPlaybackSeq(seq)
              }}
              onSpeedChange={setSpeed}
            />
          </>
        )}

        {activeTab === "narrative" && (
          <NarrativeView
            baseRecord={baseRecord}
            activeRecord={activeRecord}
            cf={cf}
            onChangeCf={setCf}
            onResetCf={() => setCf({})}
            onOpenCanvas={() => setActiveTab("canvas")}
            onSelectNode={(id) => {
              setSelectedNodeId(id)
              setActiveTab("canvas")
            }}
            decisionApprovals={decisionApprovals}
            onRecordDecision={handleRecordDecision}
          />
        )}

        {activeTab === "charts" && (
          <div className="fw-charts-grid">
            <WeeklyTrendChart
              rows={weeklyObs?.rows ?? []}
              windowDays={cf.assumptions?.windowDays ?? 14}
              coverageText={`${pack.sources.events_accounts.coverageStart} .. ${pack.sources.events_accounts.coverageEnd}`}
            />
            <SegmentComparisonChart
              title="SSO-required completion by identity provider (T4)"
              preObs={idpPre}
              postObs={idpPost}
              caption="Completion by identity provider for accounts that require single sign-on. The data table lists the comparison windows and denominators."
            />
            <SegmentComparisonChart
              title="Completion by plan tier (T2)"
              preObs={planPre}
              postObs={planPost}
              caption="Completion across plan tiers for the selected comparison period."
            />
            <HypothesisMatrix
              claims={activeRecord.claims}
              onSelectNode={(id) => {
                setSelectedNodeId(id)
                setActiveTab("canvas")
              }}
            />
          </div>
        )}

        {activeTab === "trace" && (
          <section style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {hasVerifierRevision && (
              <div className="fw-callout">
                <strong>Execution and review are separate.</strong> The original verifier recorded{" "}
                <strong>{priorRecommendation.replaceAll("_", " ")}</strong> at event #{verificationEvent?.seq}.
                After a deterministic rule correction, the same observations were checked offline and the
                stored replay recommendation became <strong>{replayPosture?.replaceAll("_", " ")}</strong>.
                The event log below was not rewritten. Source changes you make here are another local
                recalculation, not a new agent run.
              </div>
            )}
            <TraceSwimlaneChart
              events={baseRecord.trace.events}
              activeSeq={playbackSeq}
              onSelectSeq={(seq) => setPlaybackSeq(seq)}
            />
            <div className="fw-card-flat">
              <h3 className="fw-h3">Sanitized execution event log</h3>
              <div className="fw-table-wrap">
                <table className="fw-table">
                  <thead>
                    <tr>
                      <th>Seq</th>
                      <th>Elapsed</th>
                      <th>Agent</th>
                      <th>Event</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRecord.trace.events.map((ev) => (
                      <tr
                        key={ev.seq}
                        style={{
                          background:
                            ev.seq === playbackSeq ? "var(--hl)" : undefined,
                        }}
                      >
                        <td className="mono">{ev.seq}</td>
                        <td className="mono">{(ev.elapsedMs / 1000).toFixed(2)}s</td>
                        <td className="mono">{ev.agent}</td>
                        <td className="mono">{ev.kind}</td>
                        <td className="mono" style={{ fontSize: "0.74rem", maxWidth: 480, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {JSON.stringify(ev.payload).slice(0, 140)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {activeTab === "challenge" && (
          <ChallengePanel
            baseRecord={baseRecord}
            activeRecord={activeRecord}
            cf={cf}
            onChange={setCf}
            onReset={() => setCf({})}
          />
        )}

      </div>

      <details className="fw-truth-disclosure">
        <summary>
          Known synthetic ground truth (UI-only reveal · never readable by agent tools or verifier)
        </summary>
        <div style={{ marginTop: 10, fontSize: "0.88rem" }}>
          <p style={{ margin: "0 0 6px" }}>
            <strong>Planted ground truth for Kestrel pack <code>main</code> (seed 418):</strong>{" "}
            Release <code>v4.18.0</code> (2026-09-15 10:00 UTC) enabled{" "}
            <code>auth.sso_redirect_v2</code> at 50% of SSO accounts by hash bucket (Sep 15–21)
            and 100% on Sep 22, dropping Microsoft Entra <code>identity_configured</code> step
            success from 95% to 48% and nudging Okta from 95% to 90% (small/ambiguous) with
            Google unaffected.
          </p>
          <p style={{ margin: 0, color: "var(--fg-2)" }}>
            Confounders planted simultaneously: (1) a paid-social campaign (Sep 10 – Oct 10)
            tripling lower-converting self-serve signups; (2) a client SDK 4.18.0 retry bug
            duplicating ~14% of web <code>signup_completed</code> rows on Sep 15–19; (3) 64
            internal QA accounts on Sep 14–15; (4) zero-effect pricing copy & checklist
            refreshes; (5) 6 unlinked helpdesk tickets with duplicated company names; and (6) an
            adversarial prompt-injection ticket trying to force blaming paid social.
          </p>
        </div>
      </details>
    </main>
  )
}
