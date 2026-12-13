import "@xyflow/react/dist/style.css"
import { useEffect, useMemo, useRef } from "react"
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react"
import type { NodeType } from "@/domain/schemas"
import type { GraphModel, GraphNodeData } from "@/graph/build"
import { computeEvidenceChain } from "@/graph/chains"
import { computeDeterministicLayout, NODE_DIMENSIONS } from "@/graph/layout"

const NODE_TYPE_LABELS: Record<NodeType, string> = {
  question: "Question",
  source: "Source",
  hypothesis: "Hypothesis",
  test: "Test",
  observation: "Observation",
  contradiction: "Contradiction",
  recommendation: "Recommendation",
  decision: "Decision",
}

type FlowNodeData = GraphNodeData & {
  isSelected: boolean
  isInChain: boolean
  isDimmed: boolean
  onSelect: (id: string) => void
}

function FieldworkNode({ data }: NodeProps<Node<FlowNodeData>>) {
  const dim = NODE_DIMENSIONS[data.nodeType]
  const classes = [
    "fw-node",
    `fw-node-type-${data.nodeType}`,
    data.isSelected ? "fw-node-selected" : "",
    data.isInChain && !data.isSelected ? "fw-node-in-chain" : "",
    data.isDimmed ? "fw-node-dimmed" : "",
  ]
    .filter(Boolean)
    .join(" ")

  return (
    <div
      className={classes}
      style={{ width: dim.width, minHeight: dim.height, cursor: "pointer" }}
      data-node-id={data.id}
      data-node-type={data.nodeType}
      onClick={(e) => {
        e.stopPropagation()
        data.onSelect(data.id)
      }}
    >
      <Handle type="target" position={Position.Left} style={{ background: "var(--line)" }} />
      <div className="fw-node-head">
        <span className="fw-node-kind">{NODE_TYPE_LABELS[data.nodeType]}</span>
        {data.status && (
          <span className={`fw-badge fw-badge-${data.status}`} style={{ fontSize: "0.62rem", padding: "1px 6px" }}>
            {String(data.status).replaceAll("_", " ")}
          </span>
        )}
      </div>
      <div className="fw-node-title" title={data.label}>
        {data.label}
      </div>
      {data.metricBadge && (
        <div className="fw-node-metric" title={data.metricBadge}>
          {data.metricBadge}
        </div>
      )}
      <Handle type="source" position={Position.Right} style={{ background: "var(--line)" }} />
    </div>
  )
}

const nodeTypes = { fieldwork: FieldworkNode }

interface GraphCanvasInnerProps {
  graph: GraphModel
  playbackSeq: number
  isPlaying: boolean
  selectedNodeId: string | null
  searchQuery: string
  typeFilter: NodeType | "all"
  graphMode?: "focused" | "full"
  totalFullNodeCount?: number
  onToggleGraphMode?: () => void
  onSelectNode: (nodeId: string | null) => void
  onFocusInspector?: () => void
}

function GraphCanvasInner({
  graph,
  playbackSeq,
  isPlaying,
  selectedNodeId,
  searchQuery,
  typeFilter,
  graphMode = "focused",
  totalFullNodeCount,
  onToggleGraphMode,
  onSelectNode,
  onFocusInspector,
}: GraphCanvasInnerProps) {
  const { fitView } = useReactFlow()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const layout = useMemo(() => computeDeterministicLayout(graph), [graph])
  const chain = useMemo(
    () => computeEvidenceChain(graph, selectedNodeId),
    [graph, selectedNodeId]
  )

  const reducedMotion = useMemo(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    []
  )

  const needle = searchQuery.trim().toLowerCase()

  const visibleNodes = useMemo(() => {
    return graph.nodes.filter((n) => {
      if (n.introducedAtSeq > playbackSeq) return false
      if (typeFilter !== "all" && n.nodeType !== typeFilter) return false
      if (needle && !n.searchText.includes(needle)) return false
      return true
    })
  }, [graph.nodes, playbackSeq, typeFilter, needle])

  const visibleNodeIdSet = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes]
  )

  const flowNodes: Node<FlowNodeData>[] = useMemo(() => {
    return visibleNodes.map((n) => {
      const pos = layout.positions.get(n.id) ?? { x: 0, y: 0 }
      const isSelected = n.id === selectedNodeId
      const isInChain = chain ? chain.nodeIds.has(n.id) : false
      const isDimmed = Boolean(chain && !isInChain)
      return {
        id: n.id,
        type: "fieldwork",
        position: pos,
        selected: isSelected,
        data: {
          ...n,
          isSelected,
          isInChain,
          isDimmed,
          onSelect: onSelectNode,
        },
      }
    })
  }, [visibleNodes, layout.positions, selectedNodeId, chain, onSelectNode])

  const flowEdges: Edge[] = useMemo(() => {
    return graph.edges
      .filter(
        (e) =>
          e.introducedAtSeq <= playbackSeq &&
          visibleNodeIdSet.has(e.source) &&
          visibleNodeIdSet.has(e.target)
      )
      .map((e) => {
        const inChain = chain ? chain.edgeIds.has(e.id) : false
        const dimmed = Boolean(chain && !inChain)
        const stroke =
          e.relationType === "contradicts"
            ? "var(--rust)"
            : e.relationType === "supports"
              ? "var(--teal)"
              : inChain
                ? "var(--line)"
                : "var(--fg-2)"
        const isActiveEdge =
          isPlaying &&
          !reducedMotion &&
          Math.abs(e.introducedAtSeq - playbackSeq) <= 2

        return {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label,
          animated: isActiveEdge,
          style: {
            stroke,
            strokeWidth: inChain ? 2.6 : 1.5,
            opacity: dimmed ? 0.2 : 0.92,
            strokeDasharray:
              e.relationType === "contradicts" ? "5 4" : undefined,
          },
          labelStyle: {
            fontSize: 10,
            fontFamily: "var(--font-mono)",
            fill: "var(--fg-2)",
            opacity: dimmed ? 0.2 : 1,
          },
          labelBgStyle: {
            fill: "var(--surface)",
            fillOpacity: 0.9,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 14,
            height: 14,
          },
        }
      })
  }, [graph.edges, playbackSeq, visibleNodeIdSet, chain, isPlaying, reducedMotion])

  const visibleOrderedIds = useMemo(
    () => layout.orderedNodeIds.filter((id) => visibleNodeIdSet.has(id)),
    [layout.orderedNodeIds, visibleNodeIdSet]
  )

  const selectedNodeIdRef = useRef(selectedNodeId)
  useEffect(() => {
    selectedNodeIdRef.current = selectedNodeId
  }, [selectedNodeId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const duration = reducedMotion ? 0 : 220
      const currentSelected = selectedNodeIdRef.current

      if (graphMode === "focused") {
        // Focus on the selected node or primary evidence anchor at a legible landing zoom.
        const anchorId =
          (currentSelected &&
            graph.nodes.some((n) => n.id === currentSelected) &&
            currentSelected) ||
          graph.nodes.find((n) => n.id === "obs-t5-canary")?.id ||
          graph.nodes.find((n) => n.nodeType === "recommendation")?.id ||
          null

        if (anchorId) {
          const focusIds = new Set<string>([anchorId])
          for (const edge of graph.edges) {
            if (edge.target === anchorId && focusIds.size < 4) {
              focusIds.add(edge.source)
            } else if (edge.source === anchorId && focusIds.size < 4) {
              focusIds.add(edge.target)
            }
          }
          void fitView({
            nodes: Array.from(focusIds).map((id) => ({ id })),
            padding: 0.22,
            minZoom: 0.58,
            maxZoom: 0.96,
            duration,
          })
          return
        }
      }

      void fitView({ padding: 0.14, duration })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [graph, graphMode, fitView, reducedMotion])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (visibleOrderedIds.length === 0) return
    if (e.key === "Escape") {
      onSelectNode(null)
      return
    }
    if (e.key === "Enter" && selectedNodeId) {
      e.preventDefault()
      onFocusInspector?.()
      return
    }
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault()
      const idx = selectedNodeId ? visibleOrderedIds.indexOf(selectedNodeId) : -1
      const next = visibleOrderedIds[(idx + 1) % visibleOrderedIds.length]!
      onSelectNode(next)
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault()
      const idx = selectedNodeId ? visibleOrderedIds.indexOf(selectedNodeId) : 0
      const prev =
        visibleOrderedIds[
          (idx - 1 + visibleOrderedIds.length) % visibleOrderedIds.length
        ]!
      onSelectNode(prev)
    }
  }

  return (
    <div className="fw-canvas-shell">
      <div className="fw-canvas-toolbar">
        <span className="mono">
          Showing <strong>{visibleNodes.length}</strong> of {graph.nodes.length} nodes ·{" "}
          {flowEdges.length} edges
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          {onToggleGraphMode && (
            <button
              type="button"
              className="fw-btn fw-btn-secondary fw-btn-sm"
              onClick={onToggleGraphMode}
            >
              {graphMode === "focused"
                ? `Show full graph (${totalFullNodeCount ?? graph.nodes.length})`
                : "Focused view"}
            </button>
          )}
          <button
            type="button"
            className="fw-btn fw-btn-secondary fw-btn-sm"
            onClick={() => void fitView({ padding: 0.14, duration: reducedMotion ? 0 : 200 })}
          >
            Fit view
          </button>
          {selectedNodeId && visibleNodeIdSet.has(selectedNodeId) && (
            <button
              type="button"
              className="fw-btn fw-btn-secondary fw-btn-sm"
              onClick={() => void fitView({
                nodes: [{ id: selectedNodeId }],
                padding: 0.24,
                maxZoom: 1.1,
                duration: reducedMotion ? 0 : 200,
              })}
            >
              Zoom to selection
            </button>
          )}
          {selectedNodeId && (
            <button
              type="button"
              className="fw-btn fw-btn-secondary fw-btn-sm"
              onClick={() => onSelectNode(null)}
            >
              Clear chain
            </button>
          )}
        </div>
      </div>

      <div
        ref={stageRef}
        className="fw-canvas-stage"
        tabIndex={0}
        role="region"
        aria-label="Interactive investigation evidence graph. Use arrow keys to step across nodes and Enter to inspect."
        onKeyDown={handleKeyDown}
        data-visible-node-count={visibleNodes.length}
      >
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => onSelectNode(node.id)}
          onPaneClick={() => onSelectNode(null)}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          minZoom={0.25}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={22} size={1} color="var(--rule)" />
          <Controls showInteractive={false} showFitView={false} />
          <MiniMap
            pannable
            zoomable
            nodeStrokeWidth={2}
            nodeColor={(node) => {
              const data = node.data as FlowNodeData | undefined
              if (data?.isSelected) return "var(--yellow)"
              if (data?.status === "supported" || data?.status === "proceed" || data?.status === "ok") {
                return "var(--teal)"
              }
              if (data?.status === "contradicted" || data?.status === "withhold" || data?.status === "unavailable") {
                return "var(--rust)"
              }
              return "var(--fg-2)"
            }}
            maskColor="rgb(28 22 19 / 0.22)"
            style={{
              background: "var(--surface-2)",
              border: "1.5px solid var(--line)",
            }}
          />
        </ReactFlow>
      </div>
    </div>
  )
}

export function GraphCanvas(props: GraphCanvasInnerProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  )
}
