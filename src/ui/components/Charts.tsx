import { useState } from "react"
import type {
  AgentEvent,
  Claim,
  Observation,
  QueryResultRow,
} from "@/domain/schemas"

interface WeeklyTrendChartProps {
  rows: QueryResultRow[]
  title?: string
  windowDays?: number
  coverageText: string
}

export function WeeklyTrendChart({
  rows,
  title = "Weekly onboarding completion with release & flag markers",
  windowDays = 14,
  coverageText,
}: WeeklyTrendChartProps) {
  const [showTable, setShowTable] = useState(false)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const width = 680
  const height = 250
  const pad = { top: 28, right: 20, bottom: 42, left: 48 }
  const innerW = width - pad.left - pad.right
  const innerH = height - pad.top - pad.bottom

  const validRows = rows.filter((r) => r.rate !== null)
  const yMin = 0.2
  const yMax = 0.7
  const xFor = (idx: number) =>
    validRows.length <= 1
      ? pad.left + innerW / 2
      : pad.left + (idx / (validRows.length - 1)) * innerW
  const yFor = (rate: number) =>
    pad.top + innerH - ((Math.max(yMin, Math.min(yMax, rate)) - yMin) / (yMax - yMin)) * innerH

  const linePath = validRows
    .map((r, i) => `${i === 0 ? "M" : "L"}${xFor(i).toFixed(1)},${yFor(r.rate ?? 0).toFixed(1)}`)
    .join(" ")

  const bandUpper = validRows
    .map((r, i) => `${i === 0 ? "M" : "L"}${xFor(i).toFixed(1)},${yFor(r.wilson95 ? r.wilson95[1] : r.rate ?? 0).toFixed(1)}`)
    .join(" ")
  const bandLower = [...validRows]
    .reverse()
    .map((r, revIdx) => {
      const i = validRows.length - 1 - revIdx
      return `L${xFor(i).toFixed(1)},${yFor(r.wilson95 ? r.wilson95[0] : r.rate ?? 0).toFixed(1)}`
    })
    .join(" ")
  const bandPath = validRows.length > 1 ? `${bandUpper} ${bandLower} Z` : ""

  const sep14Idx = validRows.findIndex((r) => r.group === "2026-09-14")
  const sep21Idx = validRows.findIndex((r) => r.group === "2026-09-21")
  const activeRow = hoveredIdx !== null ? validRows[hoveredIdx] : null

  return (
    <figure className="fw-figure">
      <div className="fw-figure-head">
        <div>
          <h3 className="fw-h3">{title}</h3>
          {activeRow && (
            <p className="mono" style={{ margin: 0, fontSize: "0.78rem", color: "var(--fg-2)" }}>
              Week of {activeRow.group}: {((activeRow.rate ?? 0) * 100).toFixed(1)}% ({activeRow.numerator}/{activeRow.denominator})
              {activeRow.wilson95
                ? ` · 95% Wilson [${(activeRow.wilson95[0] * 100).toFixed(1)}%, ${(activeRow.wilson95[1] * 100).toFixed(1)}%]`
                : ""}
            </p>
          )}
        </div>
        <button
          type="button"
          className="fw-btn fw-btn-secondary fw-btn-sm"
          onClick={() => setShowTable((s) => !s)}
          aria-expanded={showTable}
        >
          {showTable ? "Hide data table" : "Show data table"}
        </button>
      </div>

      {validRows.length === 0 ? (
        <p className="fw-callout">No weekly trend rows available under current source toggles.</p>
      ) : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title}. Weekly ${windowDays}-day onboarding completion rates with 95% Wilson intervals and deployment markers.`}
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          {[0.2, 0.3, 0.4, 0.5, 0.6, 0.7].map((tick) => (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={yFor(tick)}
                y2={yFor(tick)}
                stroke="var(--rule)"
                strokeDasharray={tick === 0.5 ? "3 3" : undefined}
              />
              <text
                x={pad.left - 8}
                y={yFor(tick) + 4}
                textAnchor="end"
                fill="var(--fg-2)"
                fontSize="11"
                className="mono"
              >
                {Math.round(tick * 100)}%
              </text>
            </g>
          ))}

          {sep14Idx >= 0 && (
            <g>
              <line
                x1={xFor(sep14Idx)}
                x2={xFor(sep14Idx)}
                y1={pad.top}
                y2={height - pad.bottom}
                stroke="var(--rust)"
                strokeWidth="1.75"
                strokeDasharray="4 3"
              />
              <text
                x={xFor(sep14Idx) + 4}
                y={pad.top + 11}
                fill="var(--rust)"
                fontSize="10"
                fontWeight="700"
                className="mono"
              >
                v4.18 + 50% flag (Sep 15)
              </text>
            </g>
          )}

          {sep21Idx >= 0 && (
            <g>
              <line
                x1={xFor(sep21Idx)}
                x2={xFor(sep21Idx)}
                y1={pad.top + 18}
                y2={height - pad.bottom}
                stroke="var(--amber)"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
              <text
                x={xFor(sep21Idx) + 4}
                y={pad.top + 28}
                fill="var(--amber)"
                fontSize="10"
                fontWeight="700"
                className="mono"
              >
                100% flag (Sep 22)
              </text>
            </g>
          )}

          {bandPath && <path d={bandPath} fill="var(--teal-bg)" opacity="0.72" />}
          <path d={linePath} fill="none" stroke="var(--fg)" strokeWidth="2.5" />

          {validRows.map((r, i) => (
            <g key={r.group}>
              <circle
                cx={xFor(i)}
                cy={yFor(r.rate ?? 0)}
                r={hoveredIdx === i ? 6 : 4.2}
                fill={hoveredIdx === i ? "var(--yellow)" : "var(--teal)"}
                stroke="var(--fg)"
                strokeWidth="1.5"
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                <title>
                  Week {r.group}: {((r.rate ?? 0) * 100).toFixed(1)}% ({r.numerator} of {r.denominator})
                </title>
              </circle>
              {(i % 2 === 0 || i === validRows.length - 1) && (
                <text
                  x={xFor(i)}
                  y={height - 14}
                  textAnchor="middle"
                  fill="var(--fg-2)"
                  fontSize="10.5"
                  className="mono"
                >
                  {r.group.slice(5)}
                </text>
              )}
            </g>
          ))}
        </svg>
      )}

      {showTable && validRows.length > 0 && (
        <div className="fw-table-wrap" style={{ marginTop: 12 }}>
          <table className="fw-table">
            <thead>
              <tr>
                <th>Cohort week</th>
                <th>Completed</th>
                <th>Denominator</th>
                <th>Rate</th>
                <th>95% Wilson CI</th>
              </tr>
            </thead>
            <tbody>
              {validRows.map((r) => (
                <tr key={r.group}>
                  <td className="mono">{r.group}</td>
                  <td className="mono">{r.numerator}</td>
                  <td className="mono">{r.denominator}</td>
                  <td className="mono">{((r.rate ?? 0) * 100).toFixed(1)}%</td>
                  <td className="mono">
                    {r.wilson95
                      ? `${(r.wilson95[0] * 100).toFixed(1)}% – ${(r.wilson95[1] * 100).toFixed(1)}%`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <figcaption className="fw-figcaption">
        <strong>Metric:</strong> Distinct non-internal accounts completing onboarding within {windowDays} days of first{" "}
        <code>signup_completed</code>. Shaded band shows 95% Wilson intervals. <strong>Coverage:</strong> {coverageText}
      </figcaption>
    </figure>
  )
}

interface SegmentComparisonChartProps {
  title: string
  preObs: Observation | undefined
  postObs: Observation | undefined
  caption: string
}

export function SegmentComparisonChart({
  title,
  preObs,
  postObs,
  caption,
}: SegmentComparisonChartProps) {
  const [showTable, setShowTable] = useState(false)

  const preMap = new Map((preObs?.rows ?? []).map((r) => [r.group, r]))
  const postMap = new Map((postObs?.rows ?? []).map((r) => [r.group, r]))
  const groups = Array.from(new Set([...preMap.keys(), ...postMap.keys()])).sort()

  const rowH = 54
  const width = 560
  const height = Math.max(120, groups.length * rowH + 34)
  const labelW = 120
  const barMaxW = width - labelW - 95

  return (
    <figure className="fw-figure">
      <div className="fw-figure-head">
        <h3 className="fw-h3">{title}</h3>
        <button
          type="button"
          className="fw-btn fw-btn-secondary fw-btn-sm"
          onClick={() => setShowTable((s) => !s)}
          aria-expanded={showTable}
        >
          {showTable ? "Hide data table" : "Show data table"}
        </button>
      </div>

      {groups.length === 0 ? (
        <p className="fw-callout">Segment comparison unavailable under active filters or excluded sources.</p>
      ) : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title}
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          {groups.map((grp, idx) => {
            const y = 16 + idx * rowH
            const pre = preMap.get(grp)
            const post = postMap.get(grp)
            const preRate = pre?.rate ?? 0
            const postRate = post?.rate ?? 0
            return (
              <g key={grp} transform={`translate(0, ${y})`}>
                <text
                  x={labelW - 10}
                  y={24}
                  textAnchor="end"
                  fill="var(--fg)"
                  fontSize="12"
                  fontWeight="700"
                  className="mono"
                >
                  {grp}
                </text>
                <rect
                  x={labelW}
                  y={4}
                  width={Math.max(2, preRate * barMaxW)}
                  height={14}
                  rx={3}
                  fill="var(--muted-bg)"
                  stroke="var(--fg)"
                  strokeWidth="1.2"
                />
                <text
                  x={labelW + preRate * barMaxW + 6}
                  y={15}
                  fill="var(--fg-2)"
                  fontSize="10.5"
                  className="mono"
                >
                  Pre {(preRate * 100).toFixed(1)}% (n={pre?.denominator ?? 0})
                </text>

                <rect
                  x={labelW}
                  y={22}
                  width={Math.max(2, postRate * barMaxW)}
                  height={14}
                  rx={3}
                  fill={postRate < preRate - 0.1 ? "var(--rust)" : "var(--teal)"}
                  stroke="var(--fg)"
                  strokeWidth="1.2"
                />
                <text
                  x={labelW + postRate * barMaxW + 6}
                  y={33}
                  fill="var(--fg)"
                  fontSize="10.5"
                  fontWeight="700"
                  className="mono"
                >
                  Post {(postRate * 100).toFixed(1)}% (n={post?.denominator ?? 0})
                </text>
              </g>
            )
          })}
        </svg>
      )}

      {showTable && groups.length > 0 && (
        <div className="fw-table-wrap" style={{ marginTop: 10 }}>
          <table className="fw-table">
            <thead>
              <tr>
                <th>Segment</th>
                <th>Pre rate (n)</th>
                <th>Post rate (n)</th>
                <th>Diff (pp)</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((grp) => {
                const pre = preMap.get(grp)
                const post = postMap.get(grp)
                const diff =
                  pre?.rate != null && post?.rate != null
                    ? ((post.rate - pre.rate) * 100).toFixed(1)
                    : "—"
                return (
                  <tr key={grp}>
                    <td className="mono">{grp}</td>
                    <td className="mono">
                      {pre?.rate != null
                        ? `${(pre.rate * 100).toFixed(1)}% (${pre.numerator}/${pre.denominator})`
                        : "—"}
                    </td>
                    <td className="mono">
                      {post?.rate != null
                        ? `${(post.rate * 100).toFixed(1)}% (${post.numerator}/${post.denominator})`
                        : "—"}
                    </td>
                    <td className="mono">{diff} pp</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <figcaption className="fw-figcaption">{caption}</figcaption>
    </figure>
  )
}

interface HypothesisMatrixProps {
  claims: Claim[]
  onSelectNode?: (nodeId: string) => void
}

export function HypothesisMatrix({ claims, onSelectNode }: HypothesisMatrixProps) {
  return (
    <figure className="fw-figure">
      <div className="fw-figure-head">
        <h3 className="fw-h3">Competing hypotheses & deterministic evidence counts</h3>
      </div>
      <div className="fw-table-wrap">
        <table className="fw-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Status</th>
              <th>Supporting</th>
              <th>Contradicting</th>
              <th>Missing</th>
            </tr>
          </thead>
          <tbody>
            {claims.map((c) => (
              <tr key={c.id}>
                <td>
                  <button
                    type="button"
                    className="fw-btn fw-btn-secondary fw-btn-sm"
                    style={{ textAlign: "left" }}
                    onClick={() => onSelectNode?.(c.hypothesisId ?? c.id)}
                  >
                    {c.category.replaceAll("_", " ")}
                  </button>
                </td>
                <td>
                  <span className={`fw-badge fw-badge-${c.status}`}>
                    {c.status.replaceAll("_", " ")}
                  </span>
                </td>
                <td className="mono">{c.supportingObsIds.length}</td>
                <td className="mono">{c.contradictingObsIds.length}</td>
                <td className="mono">{c.missingObsIds.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption className="fw-figcaption">
        Categorical verdicts computed strictly by deterministic verification rules from tool observations. No fabricated confidence scores are shown.
      </figcaption>
    </figure>
  )
}

interface TraceSwimlaneChartProps {
  events: AgentEvent[]
  activeSeq: number
  onSelectSeq: (seq: number) => void
}

export function TraceSwimlaneChart({
  events,
  activeSeq,
  onSelectSeq,
}: TraceSwimlaneChartProps) {
  const agents = Array.from(new Set(events.map((e) => e.agent)))
  const maxMs = Math.max(10, ...events.map((e) => e.elapsedMs))
  const width = 680
  const rowH = 38
  const height = Math.max(120, agents.length * rowH + 40)
  const leftW = 180
  const plotW = width - leftW - 24

  return (
    <figure className="fw-figure">
      <div className="fw-figure-head">
        <h3 className="fw-h3">Execution trace swimlanes</h3>
        <span className="mono" style={{ fontSize: "0.78rem", color: "var(--fg-2)" }}>
          {events.length} events · {(maxMs / 1000).toFixed(2)}s elapsed
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Execution trace swimlane timeline by agent"
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        {agents.map((agent, idx) => {
          const y = 24 + idx * rowH
          const agentEvents = events.filter((e) => e.agent === agent)
          return (
            <g key={agent}>
              <text
                x={leftW - 10}
                y={y + 4}
                textAnchor="end"
                fill="var(--fg)"
                fontSize="11"
                fontWeight="700"
                className="mono"
              >
                {agent}
              </text>
              <line
                x1={leftW}
                x2={width - 20}
                y1={y}
                y2={y}
                stroke="var(--rule)"
                strokeWidth="1.5"
              />
              {agentEvents.map((ev) => {
                const cx = leftW + (ev.elapsedMs / maxMs) * plotW
                const isSelected = ev.seq === activeSeq
                const fill =
                  ev.kind === "error" || ev.kind === "limit_reached"
                    ? "var(--rust)"
                    : ev.kind === "observation_recorded" || ev.kind === "verification"
                      ? "var(--teal)"
                      : ev.kind === "tool_called"
                        ? "var(--amber)"
                        : "var(--fg)"
                return (
                  <circle
                    key={ev.seq}
                    cx={cx}
                    cy={y}
                    r={isSelected ? 6.5 : 4.2}
                    fill={isSelected ? "var(--yellow)" : fill}
                    stroke="var(--fg)"
                    strokeWidth="1.2"
                    style={{ cursor: "pointer" }}
                    onClick={() => onSelectSeq(ev.seq)}
                  >
                    <title>
                      #{ev.seq} [{ev.agent}] {ev.kind} ({(ev.elapsedMs / 1000).toFixed(2)}s)
                    </title>
                  </circle>
                )
              })}
            </g>
          )
        })}
      </svg>
      <figcaption className="fw-figcaption">
        Click any event dot to scrub playback to that exact sequence number. Parallel investigator lanes overlap in real elapsed time.
      </figcaption>
    </figure>
  )
}
