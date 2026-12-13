import dagre from "@dagrejs/dagre"
import type { NodeType } from "@/domain/schemas"
import type { GraphModel } from "./build"

export interface NodeDimensions {
  width: number
  height: number
}

export const NODE_DIMENSIONS: Record<NodeType, NodeDimensions> = {
  question: { width: 270, height: 108 },
  source: { width: 230, height: 84 },
  test: { width: 230, height: 88 },
  observation: { width: 256, height: 104 },
  hypothesis: { width: 266, height: 112 },
  contradiction: { width: 248, height: 100 },
  recommendation: { width: 276, height: 114 },
  decision: { width: 264, height: 108 },
}

export interface LayoutResult {
  positions: Map<string, { x: number; y: number }>
  orderedNodeIds: string[]
}

/**
 * Deterministic LR dagre layout computed once on the full record graph so playback
 * reveals nodes by introducedAtSeq with zero relayout jumps.
 */
export function computeDeterministicLayout(model: GraphModel): LayoutResult {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({
    rankdir: "LR",
    nodesep: 24,
    ranksep: 68,
    marginx: 24,
    marginy: 24,
  })

  for (const node of model.nodes) {
    const dim = NODE_DIMENSIONS[node.nodeType]
    g.setNode(node.id, { width: dim.width, height: dim.height })
  }

  for (const edge of model.edges) {
    g.setEdge(edge.source, edge.target)
  }

  dagre.layout(g)

  const positions = new Map<string, { x: number; y: number }>()
  for (const node of model.nodes) {
    const dim = NODE_DIMENSIONS[node.nodeType]
    const pos = g.node(node.id)
    if (pos) {
      positions.set(node.id, {
        x: Math.round(pos.x - dim.width / 2),
        y: Math.round(pos.y - dim.height / 2),
      })
    } else {
      positions.set(node.id, { x: 0, y: 0 })
    }
  }

  const orderedNodeIds = [...model.nodes]
    .sort((a, b) => {
      const pa = positions.get(a.id) ?? { x: 0, y: 0 }
      const pb = positions.get(b.id) ?? { x: 0, y: 0 }
      if (Math.abs(pa.x - pb.x) > 40) return pa.x - pb.x
      if (pa.y !== pb.y) return pa.y - pb.y
      return a.id.localeCompare(b.id)
    })
    .map((n) => n.id)

  return { positions, orderedNodeIds }
}
