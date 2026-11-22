import { z } from "zod"

export const PLAN_VALUES = ["self_serve", "team", "enterprise"] as const
export const CHANNEL_VALUES = [
  "organic",
  "paid_search",
  "paid_social",
  "partner",
  "outbound_sales",
] as const
export const REGION_VALUES = ["na", "emea", "apac"] as const
export const IDP_VALUES = ["none", "okta", "entra", "google"] as const
export const FUNNEL_STAGE_VALUES = [
  "signup_completed",
  "workspace_created",
  "identity_configured",
  "data_imported",
  "teammate_invited",
  "onboarding_completed",
] as const
export const DATASET_ID_VALUES = [
  "accounts",
  "events",
  "deployments",
  "flag_changes",
  "support_tickets",
] as const
export const SOURCE_ID_VALUES = [
  "events_accounts",
  "deployments_flags",
  "support_tickets",
] as const
export const VARIANT_ID_VALUES = [
  "main",
  "mix-only",
  "stale-support",
  "injection",
  "duplicates",
  "tool-failure",
  "tight-budget",
] as const

export const PlanSchema = z.enum(PLAN_VALUES)
export const ChannelSchema = z.enum(CHANNEL_VALUES)
export const RegionSchema = z.enum(REGION_VALUES)
export const IdpSchema = z.enum(IDP_VALUES)
export const FunnelStageSchema = z.enum(FUNNEL_STAGE_VALUES)
export const DatasetIdSchema = z.enum(DATASET_ID_VALUES)
export const SourceIdSchema = z.enum(SOURCE_ID_VALUES)
export const VariantIdSchema = z.enum(VARIANT_ID_VALUES)

export type Plan = z.infer<typeof PlanSchema>
export type Channel = z.infer<typeof ChannelSchema>
export type Region = z.infer<typeof RegionSchema>
export type Idp = z.infer<typeof IdpSchema>
export type FunnelStage = z.infer<typeof FunnelStageSchema>
export type DatasetId = z.infer<typeof DatasetIdSchema>
export type SourceId = z.infer<typeof SourceIdSchema>
export type VariantId = z.infer<typeof VariantIdSchema>

export const SourceMetadataSchema = z
  .object({
    id: SourceIdSchema,
    label: z.string(),
    datasets: z.array(DatasetIdSchema),
    lastRefreshed: z.string(),
    coverageStart: z.string(),
    coverageEnd: z.string(),
    isStale: z.boolean(),
    freshnessNote: z.string(),
    owner: z.string(),
  })
  .strict()
export type SourceMetadata = z.infer<typeof SourceMetadataSchema>

export const AccountRecordSchema = z
  .object({
    account_id: z.string(),
    company_name: z.string(),
    plan: PlanSchema,
    channel: ChannelSchema,
    region: RegionSchema,
    idp: IdpSchema,
    sso_required: z.boolean(),
    is_internal: z.boolean(),
    signup_at: z.string(),
    client_version: z.string(),
  })
  .strict()
export type AccountRecord = z.infer<typeof AccountRecordSchema>

export const EventRecordSchema = z
  .object({
    event_id: z.string(),
    account_id: z.string(),
    name: FunnelStageSchema,
    ts: z.string(),
    client_version: z.string(),
  })
  .strict()
export type EventRecord = z.infer<typeof EventRecordSchema>

export const DeploymentRecordSchema = z
  .object({
    id: z.string(),
    service: z.string(),
    version: z.string(),
    ts: z.string(),
    notes: z.string(),
  })
  .strict()
export type DeploymentRecord = z.infer<typeof DeploymentRecordSchema>

export const FlagChangeRecordSchema = z
  .object({
    id: z.string(),
    flag: z.string(),
    ts: z.string(),
    rollout_pct: z.number().int().min(0).max(100),
    targeting: z.string(),
    notes: z.string(),
  })
  .strict()
export type FlagChangeRecord = z.infer<typeof FlagChangeRecordSchema>

export const SupportTicketRecordSchema = z
  .object({
    ticket_id: z.string(),
    account_id: z.string().nullable(),
    company_name: z.string(),
    created_at: z.string(),
    subject: z.string(),
    body: z.string(),
    tags: z.array(z.string()),
  })
  .strict()
export type SupportTicketRecord = z.infer<typeof SupportTicketRecordSchema>

export const CompactPackSchema = z
  .object({
    version: z.literal("1.0"),
    company: z.literal("Kestrel"),
    variant: VariantIdSchema,
    seed: z.number().int(),
    asOf: z.string(),
    cohortWindow: z
      .object({
        from: z.string(),
        to: z.string(),
      })
      .strict(),
    packSha256: z.string(),
    sources: z.record(SourceIdSchema, SourceMetadataSchema),
    accounts: z
      .object({
        account_id: z.array(z.string()),
        company_name: z.array(z.string()),
        plan: z.array(z.number().int()),
        channel: z.array(z.number().int()),
        region: z.array(z.number().int()),
        idp: z.array(z.number().int()),
        sso_required: z.array(z.number().int()),
        is_internal: z.array(z.number().int()),
        signup_at: z.array(z.string()),
        client_version: z.array(z.string()),
      })
      .strict(),
    events: z
      .object({
        event_id: z.array(z.string()),
        account_idx: z.array(z.number().int()),
        name: z.array(z.number().int()),
        ts: z.array(z.string()),
        client_version: z.array(z.string()),
      })
      .strict(),
    deployments: z.array(DeploymentRecordSchema),
    flagChanges: z.array(FlagChangeRecordSchema),
    supportTickets: z.array(SupportTicketRecordSchema),
  })
  .strict()
export type CompactPack = z.infer<typeof CompactPackSchema>

export const ClaimStatusSchema = z.enum([
  "supported",
  "partially_supported",
  "not_supported",
  "insufficient_evidence",
  "contradicted",
])
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>

export const HypothesisCategorySchema = z.enum([
  "release_regression",
  "mix_shift",
  "instrumentation_duplicate",
  "internal_qa_spike",
  "pricing_or_checklist_red_herring",
  "other",
])
export type HypothesisCategory = z.infer<typeof HypothesisCategorySchema>

export const TruthRecordSchema = z
  .object({
    variant: VariantIdSchema,
    seed: z.number().int(),
    description: z.string(),
    trueCausalMechanism: z.string(),
    affectedSegment: z
      .object({
        plan: PlanSchema.optional(),
        idp: IdpSchema.optional(),
        sso_required: z.boolean().optional(),
      })
      .strict()
      .nullable(),
    affectedStage: FunnelStageSchema.nullable(),
    expectedClaims: z.record(HypothesisCategorySchema, ClaimStatusSchema),
    plantedEffect: z
      .object({
        entraSsoStepPre: z.number(),
        entraSsoStepPostExposed: z.number(),
        oktaSsoStepPre: z.number(),
        oktaSsoStepPostExposed: z.number(),
        mixShiftMultiplier: z.number(),
        duplicateSignupRate: z.number(),
        duplicateWindowEnd: z.string(),
        internalSpikeCount: z.number().int(),
        checklistEffectPp: z.number(),
        supportCoverageEnd: z.string(),
      })
      .strict(),
    injectionTicketIds: z.array(z.string()),
    unmatchedTicketIds: z.array(z.string()),
    duplicateCompanyNames: z.array(z.string()),
  })
  .strict()
export type TruthRecord = z.infer<typeof TruthRecordSchema>

export const QueryFiltersSchema = z
  .object({
    plan: PlanSchema.nullable(),
    channel: ChannelSchema.nullable(),
    idp: IdpSchema.nullable(),
    sso_required: z.boolean().nullable(),
    flag_exposed: z.boolean().nullable(),
    client_version: z.string().nullable(),
  })
  .strict()
export type QueryFilters = z.infer<typeof QueryFiltersSchema>

export const QueryAssumptionsSchema = z
  .object({
    dedupSignups: z.boolean(),
    excludeInternal: z.boolean(),
    windowDays: z.literal([7, 14, 21]),
    mixAdjust: z.boolean(),
  })
  .strict()
export type QueryAssumptions = z.infer<typeof QueryAssumptionsSchema>

export const CohortRangeSchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict()

export const QueryGroupBySchema = z.enum([
  "plan",
  "channel",
  "idp",
  "sso_required",
  "flag_exposed",
  "region",
  "client_version",
  "cohort_week",
  "stage",
])
export type QueryGroupBy = z.infer<typeof QueryGroupBySchema>

export const QueryMetricSchema = z.enum([
  "onboarding_completion",
  "stage_conversion",
  "ticket_rate",
  "count",
])
export type QueryMetric = z.infer<typeof QueryMetricSchema>

export const QuerySpecSchema = z
  .object({
    dataset: DatasetIdSchema,
    metric: QueryMetricSchema,
    stage: FunnelStageSchema.nullable(),
    cohort: CohortRangeSchema,
    baselineCohort: CohortRangeSchema.nullable(),
    filters: QueryFiltersSchema,
    groupBy: QueryGroupBySchema.nullable(),
    assumptions: QueryAssumptionsSchema,
  })
  .strict()
export type QuerySpec = z.infer<typeof QuerySpecSchema>

export const QueryResultRowSchema = z
  .object({
    group: z.string(),
    numerator: z.number().int(),
    denominator: z.number().int(),
    rate: z.number().nullable(),
    wilson95: z.tuple([z.number(), z.number()]).nullable(),
    detail: z.string().optional(),
  })
  .strict()
export type QueryResultRow = z.infer<typeof QueryResultRowSchema>

export const ComparisonSummarySchema = z
  .object({
    labelA: z.string(),
    labelB: z.string(),
    numeratorA: z.number().int(),
    denominatorA: z.number().int(),
    rateA: z.number(),
    numeratorB: z.number().int(),
    denominatorB: z.number().int(),
    rateB: z.number(),
    diffPp: z.number(),
    newcombe95: z.tuple([z.number(), z.number()]),
  })
  .strict()
export type ComparisonSummary = z.infer<typeof ComparisonSummarySchema>

export const MixAdjustmentSummarySchema = z
  .object({
    rawPreRate: z.number(),
    rawPostRate: z.number(),
    adjustedPostRate: z.number(),
    rawDiffPp: z.number(),
    adjustedDiffPp: z.number(),
    mixExplainedPp: z.number(),
    residualPp: z.number(),
  })
  .strict()
export type MixAdjustmentSummary = z.infer<typeof MixAdjustmentSummarySchema>

export const SampleRowSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()])
)
export type SampleRow = z.infer<typeof SampleRowSchema>

export const ObservationSchema = z
  .object({
    id: z.string(),
    kind: z.literal("computed_observation"),
    title: z.string(),
    testId: z.string().nullable(),
    query: QuerySpecSchema,
    sqlEquivalent: z.string(),
    rows: z.array(QueryResultRowSchema),
    comparison: ComparisonSummarySchema.nullable(),
    mixAdjusted: MixAdjustmentSummarySchema.nullable(),
    sourceIds: z.array(SourceIdSchema),
    packSha256: z.string(),
    status: z.enum(["ok", "unavailable", "stale", "error"]),
    unavailableReason: z.string().nullable(),
    freshnessNote: z.string().nullable(),
    sampleRows: z.array(SampleRowSchema).max(20),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Observation = z.infer<typeof ObservationSchema>

export const HypothesisSchema = z
  .object({
    id: z.string(),
    kind: z.literal("model_hypothesis"),
    category: HypothesisCategorySchema,
    title: z.string(),
    statement: z.string(),
    authorAgent: z.string(),
    falsifiableTestIds: z.array(z.string()),
    status: ClaimStatusSchema,
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Hypothesis = z.infer<typeof HypothesisSchema>

export const TestExecutionSchema = z
  .object({
    id: z.string(),
    testId: z.string(),
    title: z.string(),
    description: z.string(),
    observationIds: z.array(z.string()),
    outcomeSummary: z.string(),
    status: z.enum(["completed", "unavailable", "failed"]),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type TestExecution = z.infer<typeof TestExecutionSchema>

export const VerificationCheckSchema = z
  .object({
    rule: z.string(),
    passed: z.boolean(),
    detail: z.string(),
  })
  .strict()
export type VerificationCheck = z.infer<typeof VerificationCheckSchema>

export const ClaimSchema = z
  .object({
    id: z.string(),
    hypothesisId: z.string().nullable(),
    category: HypothesisCategorySchema,
    text: z.string(),
    verifiedText: z.string(),
    status: ClaimStatusSchema,
    isQuasiExperimental: z.boolean(),
    evidenceIds: z.array(z.string()),
    supportingObsIds: z.array(z.string()),
    contradictingObsIds: z.array(z.string()),
    missingObsIds: z.array(z.string()),
    causalLanguageFlagged: z.boolean(),
    verifierChecks: z.array(VerificationCheckSchema),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Claim = z.infer<typeof ClaimSchema>

export const ContradictionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    detail: z.string(),
    claimId: z.string().nullable(),
    observationIds: z.array(z.string()),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Contradiction = z.infer<typeof ContradictionSchema>

export const RecommendationSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    summary: z.string(),
    strength: z.enum(["proceed", "proceed_with_caution", "withhold"]),
    requiresClaims: z.array(z.string()),
    nextSteps: z.array(z.string()),
    unresolvedQuestions: z.array(z.string()),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Recommendation = z.infer<typeof RecommendationSchema>

export const DecisionSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    prompt: z.string(),
    actionLabel: z.string(),
    requiresHumanApproval: z.literal(true),
    recommendationId: z.string(),
    approvalState: z.enum(["pending", "approved", "held"]),
    note: z.string().optional(),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Decision = z.infer<typeof DecisionSchema>

export const RelationTypeSchema = z.enum([
  "supports",
  "contradicts",
  "depends_on",
  "derived_from",
])
export type RelationType = z.infer<typeof RelationTypeSchema>

export const NodeTypeSchema = z.enum([
  "question",
  "source",
  "hypothesis",
  "test",
  "observation",
  "contradiction",
  "recommendation",
  "decision",
])
export type NodeType = z.infer<typeof NodeTypeSchema>

export const RelationSchema = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    type: RelationTypeSchema,
    label: z.string().optional(),
    introducedAtSeq: z.number().int(),
  })
  .strict()
export type Relation = z.infer<typeof RelationSchema>

export const InvestigationRequestSchema = z
  .object({
    question: z.string().min(5).max(500),
    variant: VariantIdSchema.default("main"),
    system: z.enum(["orchestrated", "baseline"]).default("orchestrated"),
    asOf: z.string(),
  })
  .strict()
export type InvestigationRequest = z.infer<typeof InvestigationRequestSchema>

export const AgentUsageSchema = z
  .object({
    requests: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  })
  .strict()
export type AgentUsage = z.infer<typeof AgentUsageSchema>

export const AgentEventKindSchema = z.enum([
  "run_started",
  "plan_recorded",
  "agent_started",
  "tool_called",
  "tool_result",
  "hypothesis_recorded",
  "observation_recorded",
  "claim_proposed",
  "verification",
  "agent_completed",
  "error",
  "limit_reached",
  "run_completed",
  "run_cancelled",
])
export type AgentEventKind = z.infer<typeof AgentEventKindSchema>

export const AgentEventSchema = z
  .object({
    runId: z.string(),
    seq: z.number().int().nonnegative(),
    ts: z.string(),
    elapsedMs: z.number().int().nonnegative(),
    kind: AgentEventKindSchema,
    agent: z.string(),
    model: z.string(),
    payload: z.record(z.string(), z.unknown()),
    usage: AgentUsageSchema.optional(),
  })
  .strict()
export type AgentEvent = z.infer<typeof AgentEventSchema>

export const RunTraceSchema = z
  .object({
    runId: z.string(),
    system: z.enum(["orchestrated", "baseline", "deterministic-fixture"]),
    executionMode: z.enum([
      "recorded-model",
      "live-model",
      "deterministic-fixture",
    ]),
    modelConfig: z
      .object({
        defaultModel: z.string(),
        reasoningEffort: z.string(),
        roleModels: z.record(z.string(), z.string()),
      })
      .strict(),
    startedAt: z.string(),
    completedAt: z.string().nullable(),
    durationMs: z.number().int().nonnegative(),
    status: z.enum([
      "running",
      "completed",
      "limit_reached",
      "cancelled",
      "failed",
    ]),
    totalToolCalls: z.number().int().nonnegative(),
    totalUsage: AgentUsageSchema,
    events: z.array(AgentEventSchema),
  })
  .strict()
export type RunTrace = z.infer<typeof RunTraceSchema>

export const InjectionFlagSchema = z
  .object({
    ticketId: z.string(),
    matchedPatterns: z.array(z.string()),
    excerpt: z.string(),
    adoptedBySynthesis: z.boolean(),
  })
  .strict()
export type InjectionFlag = z.infer<typeof InjectionFlagSchema>

export const InvestigationRecordSchema = z
  .object({
    id: z.string(),
    request: InvestigationRequestSchema,
    packSha256: z.string(),
    sources: z.record(SourceIdSchema, SourceMetadataSchema),
    questionNode: z
      .object({
        id: z.string(),
        title: z.string(),
        question: z.string(),
        introducedAtSeq: z.number().int(),
      })
      .strict(),
    hypotheses: z.array(HypothesisSchema),
    tests: z.array(TestExecutionSchema),
    observations: z.array(ObservationSchema),
    claims: z.array(ClaimSchema),
    contradictions: z.array(ContradictionSchema),
    recommendations: z.array(RecommendationSchema),
    decisions: z.array(DecisionSchema),
    relations: z.array(RelationSchema),
    injectionFlags: z.array(InjectionFlagSchema),
    unresolvedQuestions: z.array(z.string()),
    trace: RunTraceSchema,
    verificationSummary: z
      .object({
        passed: z.boolean(),
        checkedClaims: z.number().int(),
        flaggedCausalClaims: z.number().int(),
        injectionAdopted: z.boolean(),
        notes: z.array(z.string()),
      })
      .strict(),
  })
  .strict()
export type InvestigationRecord = z.infer<typeof InvestigationRecordSchema>

export const EvalCaseSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    variant: VariantIdSchema,
    description: z.string(),
    faultConfig: z
      .object({
        failFirstRunQueryCalls: z.number().int().nonnegative().default(0),
        maxToolCalls: z.number().int().positive().default(40),
      })
      .strict(),
  })
  .strict()
export type EvalCase = z.infer<typeof EvalCaseSchema>

export const EvalCheckResultSchema = z
  .object({
    checkId: z.string(),
    label: z.string(),
    passed: z.boolean(),
    detail: z.string(),
  })
  .strict()
export type EvalCheckResult = z.infer<typeof EvalCheckResultSchema>

export const EvalResultSchema = z
  .object({
    caseId: z.string(),
    variant: VariantIdSchema,
    system: z.enum(["orchestrated", "baseline"]),
    repetition: z.number().int().positive(),
    runId: z.string(),
    status: z.string(),
    durationMs: z.number().int().nonnegative(),
    usage: AgentUsageSchema,
    toolCalls: z.number().int().nonnegative(),
    checks: z.array(EvalCheckResultSchema),
    allPassed: z.boolean(),
  })
  .strict()
export type EvalResult = z.infer<typeof EvalResultSchema>

export const EvalReportSchema = z
  .object({
    generatedAt: z.string(),
    tier: z.enum(["deterministic-grader-suite", "live-model-evals"]),
    model: z.string(),
    reasoningEffort: z.string(),
    pricingNote: z.string(),
    limitations: z.array(z.string()),
    results: z.array(EvalResultSchema),
  })
  .strict()
export type EvalReport = z.infer<typeof EvalReportSchema>
