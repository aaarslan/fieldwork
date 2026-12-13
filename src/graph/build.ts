import type {
  ClaimStatus,
  InvestigationRecord,
  NodeType,
  RelationType,
  SourceId,
} from "@/domain/schemas"

export interface GraphNodeData extends Record<string, unknown> {
  id: string
  nodeType: NodeType
  label: string
  subtitle: string
  metricBadge?: string
  status?: ClaimStatus | "ok" | "stale" | "unavailable" | "error" | "proceed" | "proceed_with_caution" | "withhold" | "pending" | "approved" | "held"
  evidenceKind?: "computed_observation" | "model_hypothesis" | "source" | "decision"
  introducedAtSeq: number
  entityId: string
  searchText: string
}

export interface GraphEdgeData extends Record<string, unknown> {
  id: string
  source: string
  target: string
  relationType: RelationType
  label: string
  introducedAtSeq: number
}

export interface GraphModel {
  nodes: GraphNodeData[]
  edges: GraphEdgeData[]
}

function summarizeObservationMetric(
  obs: InvestigationRecord["observations"][number]
): string {
  if (obs.status === "unavailable") return "Unavailable (source excluded)"
  if (obs.comparison) {
    const sign = obs.comparison.diffPp >= 0 ? "+" : ""
    return `${sign}${obs.comparison.diffPp.toFixed(1)} pp (95% CI ${obs.comparison.newcombe95[0].toFixed(1)}..${obs.comparison.newcombe95[1].toFixed(1)})`
  }
  if (obs.mixAdjusted) {
    return `Mix ${obs.mixAdjusted.mixExplainedPp.toFixed(1)} pp · Resid ${obs.mixAdjusted.residualPp.toFixed(1)} pp`
  }
  const first = obs.rows[0]
  if (first && first.rate !== null) {
    return `${(first.rate * 100).toFixed(1)}% (${first.numerator}/${first.denominator})`
  }
  if (first) {
    return `n=${first.denominator}`
  }
  return obs.status
}

export function buildInvestigationGraph(
  record: InvestigationRecord,
  excludedSources: ReadonlySet<SourceId> = new Set(),
  options?: {
    mode?: "focused" | "full"
    decisionApprovals?: Record<
      string,
      { state: "pending" | "approved" | "held"; note: string }
    >
  }
): GraphModel {
  const mode = options?.mode ?? "full"
  const nodes: GraphNodeData[] = []
  const nodeIds = new Set<string>()
  const edges: GraphEdgeData[] = []
  const edgeKeys = new Set<string>()

  const addNode = (node: GraphNodeData) => {
    if (nodeIds.has(node.id)) return
    nodeIds.add(node.id)
    nodes.push(node)
  }

  const addEdge = (
    source: string,
    target: string,
    relationType: RelationType,
    introducedAtSeq: number,
    label?: string
  ) => {
    if (!nodeIds.has(source) || !nodeIds.has(target)) return
    const key = `${source}->${target}:${relationType}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push({
      id: `edge-${edges.length + 1}`,
      source,
      target,
      relationType,
      label: label ?? relationType.replace("_", " "),
      introducedAtSeq,
    })
  }

  // 1. Question node
  addNode({
    id: record.questionNode.id,
    nodeType: "question",
    label: record.questionNode.title,
    subtitle: record.questionNode.question,
    introducedAtSeq: record.questionNode.introducedAtSeq,
    entityId: record.questionNode.id,
    searchText: `${record.questionNode.title} ${record.questionNode.question}`.toLowerCase(),
  })

  // 2. Source nodes
  for (const src of Object.values(record.sources)) {
    const isExcluded = excludedSources.has(src.id)
    addNode({
      id: `src-${src.id}`,
      nodeType: "source",
      label: src.label,
      subtitle: isExcluded
        ? "Excluded by counterfactual"
        : src.isStale
          ? `Stale · ended ${src.coverageEnd}`
          : `Coverage ${src.coverageStart}..${src.coverageEnd}`,
      status: isExcluded ? "unavailable" : src.isStale ? "stale" : "ok",
      evidenceKind: "source",
      introducedAtSeq: 0,
      entityId: src.id,
      searchText: `${src.id} ${src.label} ${src.freshnessNote}`.toLowerCase(),
    })
  }

  // 3. Hypotheses
  const hypByCategory = new Map<string, string>()
  for (const hyp of record.hypotheses) {
    hypByCategory.set(hyp.category, hyp.id)
    addNode({
      id: hyp.id,
      nodeType: "hypothesis",
      label: hyp.title,
      subtitle: hyp.statement,
      metricBadge: `Model hypothesis · ${hyp.authorAgent}`,
      status: hyp.status,
      evidenceKind: "model_hypothesis",
      introducedAtSeq: hyp.introducedAtSeq,
      entityId: hyp.id,
      searchText: `${hyp.title} ${hyp.statement} ${hyp.category} ${hyp.status}`.toLowerCase(),
    })
    addEdge(record.questionNode.id, hyp.id, "derived_from", hyp.introducedAtSeq, "hypothesizes")
  }

  // 4. Tests (included in full mode; in focused mode observations link directly from sources to hypotheses for clean legibility)
  if (mode === "full") {
    for (const t of record.tests) {
      addNode({
        id: t.id,
        nodeType: "test",
        label: t.title,
        subtitle: t.outcomeSummary,
        status: t.status === "completed" ? "ok" : t.status === "unavailable" ? "unavailable" : "error",
        introducedAtSeq: t.introducedAtSeq,
        entityId: t.id,
        searchText: `${t.testId} ${t.title} ${t.description} ${t.outcomeSummary}`.toLowerCase(),
      })
    }
  }

  // 5. Observations (in focused mode keep the key cited/decisive observations so the canvas stays readable at fit-view)
  const obsToTest = new Map<string, string>()
  for (const t of record.tests) {
    for (const oid of t.observationIds) obsToTest.set(oid, t.id)
  }

  const focusedObsIds = new Set<string>([
    "obs-t1-post",
    "obs-t3-mix",
    "obs-t4-post",
    "obs-t5-canary",
    "obs-t6-post",
    "obs-t7-tickets",
    "obs-t8-dedup",
    "obs-t9-post",
  ])
  for (const claim of record.claims) {
    for (const id of claim.supportingObsIds.slice(0, 2)) {
      if (!id.endsWith("-pre")) focusedObsIds.add(id)
    }
  }

  const selectedObservations =
    mode === "focused"
      ? record.observations.filter((o) => focusedObsIds.has(o.id))
      : record.observations

  for (const obs of selectedObservations) {
    addNode({
      id: obs.id,
      nodeType: "observation",
      label: obs.title,
      subtitle: `${obs.query.metric} · ${obs.query.cohort.from}..${obs.query.cohort.to}`,
      metricBadge: summarizeObservationMetric(obs),
      status: obs.status,
      evidenceKind: "computed_observation",
      introducedAtSeq: obs.introducedAtSeq,
      entityId: obs.id,
      searchText: `${obs.id} ${obs.title} ${obs.testId ?? ""} ${obs.sqlEquivalent} ${obs.status}`.toLowerCase(),
    })

    for (const srcId of obs.sourceIds) {
      addEdge(`src-${srcId}`, obs.id, "derived_from", obs.introducedAtSeq, "queried")
    }
    const tid = obsToTest.get(obs.id)
    if (tid && mode === "full") {
      addEdge(tid, obs.id, "derived_from", obs.introducedAtSeq, "produced")
    }
  }

  // 6. Contradictions (explicit + verified claim contradictions)
  for (const contra of record.contradictions) {
    addNode({
      id: contra.id,
      nodeType: "contradiction",
      label: contra.title,
      subtitle: contra.detail,
      status: "contradicted",
      introducedAtSeq: contra.introducedAtSeq,
      entityId: contra.id,
      searchText: `${contra.title} ${contra.detail}`.toLowerCase(),
    })
    for (const oid of contra.observationIds) {
      addEdge(oid, contra.id, "contradicts", contra.introducedAtSeq, "contradicts")
    }
    const targetClaim = record.claims.find((c) => c.id === contra.claimId)
    const targetHypId =
      targetClaim?.hypothesisId ??
      (targetClaim ? hypByCategory.get(targetClaim.category) : undefined)
    if (targetHypId) {
      addEdge(contra.id, targetHypId, "contradicts", contra.introducedAtSeq, "challenges")
    }
  }

  // Link observations to hypotheses via verified claims
  for (const claim of record.claims) {
    const hypId = claim.hypothesisId ?? hypByCategory.get(claim.category)
    if (!hypId) continue
    for (const oid of claim.supportingObsIds) {
      addEdge(oid, hypId, "supports", claim.introducedAtSeq, "supports")
    }
    for (const oid of claim.contradictingObsIds) {
      addEdge(oid, hypId, "contradicts", claim.introducedAtSeq, "contradicts")
    }
    for (const oid of claim.evidenceIds) {
      if (
        !claim.supportingObsIds.includes(oid) &&
        !claim.contradictingObsIds.includes(oid)
      ) {
        addEdge(oid, hypId, "depends_on", claim.introducedAtSeq, "cited")
      }
    }
  }

  // 7. Recommendations
  for (const rec of record.recommendations) {
    addNode({
      id: rec.id,
      nodeType: "recommendation",
      label: rec.title,
      subtitle: rec.summary,
      metricBadge: `Action posture: ${rec.strength.replaceAll("_", " ")}`,
      status: rec.strength,
      introducedAtSeq: rec.introducedAtSeq,
      entityId: rec.id,
      searchText: `${rec.title} ${rec.summary} ${rec.strength} ${rec.nextSteps.join(" ")}`.toLowerCase(),
    })
    for (const cid of rec.requiresClaims) {
      const claim = record.claims.find((c) => c.id === cid)
      const hypId = claim?.hypothesisId ?? (claim ? hypByCategory.get(claim.category) : undefined)
      if (hypId) {
        addEdge(hypId, rec.id, "depends_on", rec.introducedAtSeq, "depends on")
      }
    }
  }

  // 8. Decisions
  for (const dec of record.decisions) {
    const approvalState =
      options?.decisionApprovals?.[dec.id]?.state ?? dec.approvalState
    addNode({
      id: dec.id,
      nodeType: "decision",
      label: dec.title,
      subtitle: dec.prompt,
      metricBadge: `Human approval · ${approvalState}`,
      status: approvalState,
      evidenceKind: "decision",
      introducedAtSeq: dec.introducedAtSeq,
      entityId: dec.id,
      searchText: `${dec.title} ${dec.prompt} ${approvalState}`.toLowerCase(),
    })
    addEdge(dec.recommendationId, dec.id, "depends_on", dec.introducedAtSeq, "requires sign-off")
  }

  // Include any additional explicit relations from record.relations
  for (const rel of record.relations) {
    addEdge(rel.from, rel.to, rel.type, rel.introducedAtSeq, rel.label)
  }

  return { nodes, edges }
}
