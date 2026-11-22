import type { GraphModel } from "./build"

export interface HighlightChain {
  nodeIds: Set<string>
  edgeIds: Set<string>
}

/**
 * Given a selected node ID, highlights its full upstream evidence provenance chain
 * (all ancestors back to sources/questions/tests) plus immediate downstream dependents.
 */
export function computeEvidenceChain(
  model: GraphModel,
  selectedNodeId: string | null
): HighlightChain | null {
  if (!selectedNodeId) return null

  const incoming = new Map<string, typeof model.edges>()
  const outgoing = new Map<string, typeof model.edges>()
  for (const e of model.edges) {
    const inc = incoming.get(e.target) ?? []
    inc.push(e)
    incoming.set(e.target, inc)

    const out = outgoing.get(e.source) ?? []
    out.push(e)
    outgoing.set(e.source, out)
  }

  const nodeIds = new Set<string>([selectedNodeId])
  const edgeIds = new Set<string>()

  // Walk upstream ancestors (full provenance chain)
  const stack = [selectedNodeId]
  while (stack.length > 0) {
    const curr = stack.pop()!
    for (const edge of incoming.get(curr) ?? []) {
      edgeIds.add(edge.id)
      if (!nodeIds.has(edge.source)) {
        nodeIds.add(edge.source)
        stack.push(edge.source)
      }
    }
  }

  // Also walk downstream consequences (1-2 hops to recommendations/decisions)
  const downStack = [selectedNodeId]
  const seenDown = new Set<string>([selectedNodeId])
  while (downStack.length > 0) {
    const curr = downStack.pop()!
    for (const edge of outgoing.get(curr) ?? []) {
      edgeIds.add(edge.id)
      nodeIds.add(edge.target)
      if (!seenDown.has(edge.target)) {
        seenDown.add(edge.target)
        downStack.push(edge.target)
      }
    }
  }

  return { nodeIds, edgeIds }
}
