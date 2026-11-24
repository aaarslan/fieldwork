import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import {
  CompactPackSchema,
  EvalReportSchema,
  InvestigationRecordSchema,
  TruthRecordSchema,
  type InvestigationRecord,
} from "@/domain/schemas"
import { verifyPackIntegrity } from "@/data/pack"
import { gradeInvestigationRun } from "@/evals/grader"
import { verifyClaimsDeterministically, type RawClaimInput } from "@/verify/claims"

// Regrade archived artifacts, never run agents or recompute observations.
const SOURCE_COMMIT = "6b6301dc92f810bfadc34f2fc0a69334c6f24740"
const PACK_HASH = "c330c3cd7b25a70d47ad4cb94d65bc49d66dd62c908abab4547909d229264d28"
const HISTORICAL_DATE = "2026-11-22"
const VERSION = "duplicates-20261122-native-v1"
const ROOT = path.resolve(import.meta.dirname, "..")
const REPORT_PARENT = path.join(ROOT, "data/evals/offline")
const RUNS = [
  { id: "eval-duplicates-orchestrated-r1", system: "orchestrated", rep: 1 },
  { id: "eval-duplicates-orchestrated-r2", system: "orchestrated", rep: 2 },
  { id: "eval-duplicates-baseline-r1", system: "baseline", rep: 1 },
  { id: "eval-duplicates-baseline-r2", system: "baseline", rep: 2 },
] as const
const GRADE_OPTIONS = { maxToolCalls: 40, expectToolFailure: false }
const EXPECTED_BLOBS: Readonly<Record<string, string>> = {
  // EVALUATION.md is editorial; the source commit pins its original text.
  "package.json": "e657174007e5f5e33a9d8b3e7b1e2c96d9ff9ee5",
  "pnpm-lock.yaml": "12e140aa0401b8c01f74150ff8bc0d608f72ce7a",
  "tsconfig.json": "7be3e05f1835b10abfa4abae2bcd7596bb1e1ac9",
  "src/domain/schemas.ts": "d9f249e906476c2f29ab282ff2ceaf65d44f7231",
  "src/data/pack.ts": "5e0b90ddd91a8fc9d862b15cc665b2b26a118e62",
  "src/data/prng.ts": "f78db8b920c3df28df727c3afd75ab30984633d8",
  "src/data/variants.ts": "e51f084d9ee22de6701bc6d86cff630f5e83aedc",
  "src/analysis/stats.ts": "4ba678da85a4350f34bbf5128619537e4581c7aa",
  "src/verify/rules.ts": "b434e9ee148d32c6947c8af67396eb196774ac49",
  "src/verify/claims.ts": "a49b9a75909c049673398060246ef20eb1506b07",
  "src/verify/language.ts": "e207d2b21a6a975b4f72cee3a15db501fa026188",
  "src/verify/injection.ts": "41bec849108758dbbaaa419a1e05c1e124d5127b",
  "src/evals/grader.ts": "81b0f753256d4d26aeb44c49293d4da1508bd2de",
  "src/agents/assemble.ts": "8a6e6cdc3f053492014e0c89039b5a30d2895fae",
  "src/agents/baseline.ts": "794397a21ce910c66ef2dde67a0d396c6bced815",
  "src/agents/orchestrate.ts": "3f0c0a7d799984427c202b64da70ad924c7446b5",
  "tests/verify.test.ts": "f19d1641c5e379a55fba0efd9a6c6fe5f90563f1",
  "tests/evals.test.ts": "493fa5f4824062cb76a53f9749438e527c64c167",
  "scripts/run-evals.ts": "ed178d2563bfeacdf091c5458aeacd45854730da",
  "data/packs/duplicates.json": "e62e8f44b989059687b3fab0340f107ba9bae266",
  "data/packs/duplicates.truth.json": "177fbc1a4dff36baff42415d27321f078b707e05",
  "data/evals/live-report.json": "357b670ccba76098e230d2a73da363ad32a58daa",
  "public/data/evals.json": "357b670ccba76098e230d2a73da363ad32a58daa",
  "data/evals/traces/eval-duplicates-orchestrated-r1.json": "09d7bc87970fd52afb22416b5d97af2353ec4479",
  "data/evals/traces/eval-duplicates-orchestrated-r2.json": "8047d4092bc063ebb5d432abb270da09acee7fb0",
  "data/evals/traces/eval-duplicates-baseline-r1.json": "1b5d87f17220c1374689773d3a160edda641870e",
  "data/evals/traces/eval-duplicates-baseline-r2.json": "2d1d7e2f7ee9e007564cf36c8d3156e513c9a1b7",
}

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex")
const gitBlob = (bytes: Buffer) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex")
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative))
const equal = (a: unknown, b: unknown, message: string) => assert.deepStrictEqual(a, b, message)
const passCount = (checks: readonly { passed: boolean }[]) => checks.filter(c => c.passed).length

function snapshotInputs() {
  return Object.fromEntries(Object.entries(EXPECTED_BLOBS).map(([file, expected]) => {
    const bytes = read(file)
    const blob = gitBlob(bytes)
    assert.equal(blob, expected, `Pinned input differs: ${file}; use commit ${SOURCE_COMMIT}`)
    return [file, { bytes: bytes.length, gitBlobSha1: blob, sha256: sha256(bytes) }]
  }))
}

function readJson(relative: string): unknown {
  return JSON.parse(read(relative).toString("utf8")) as unknown
}

function rawInputs(record: InvestigationRecord, unknownFlag: boolean) {
  const events = record.trace.events.filter(e => e.kind === "claim_proposed")
  assert.equal(events.length, record.claims.length, `${record.id}: proposal count mismatch`)
  const seen = new Set<string>()
  const missingFlags: string[] = []
  const rawClaims: RawClaimInput[] = record.claims.map(c => {
    const matches = events.filter(e => e.payload.claimId === c.id)
    assert.equal(matches.length, 1, `${record.id}: missing/duplicate claim proposal ${c.id}`)
    assert(!seen.has(c.id), `${record.id}: duplicate claim ID ${c.id}`)
    seen.add(c.id)
    const p = matches[0]!.payload
    assert.equal(p.category, c.category, `${c.id}: proposal category differs`)
    assert(Array.isArray(p.evidenceIds), `${c.id}: proposal evidence missing`)
    const obsIds = new Set(record.observations.map(o => o.id))
    equal(p.evidenceIds.filter(id => obsIds.has(id)), c.evidenceIds, `${c.id}: proposal evidence differs`)
    const hasFlag = typeof p.isQuasiExperimental === "boolean"
    if (!hasFlag) missingFlags.push(c.id)
    return {
      id: c.id, hypothesisId: c.hypothesisId, category: c.category, text: c.text,
      evidenceIds: [...c.evidenceIds], introducedAtSeq: c.introducedAtSeq,
      isQuasiExperimental: hasFlag ? p.isQuasiExperimental as boolean : unknownFlag,
    }
  })
  return { rawClaims, missingFlags }
}

function aggregate(results: readonly { originalChecks: readonly { passed: boolean }[]; revisedChecks: readonly { passed: boolean }[]; system: string }[]) {
  const total = (runs: typeof results) => ({
    runs: runs.length,
    original: {
      allPassRuns: runs.filter(r => r.originalChecks.every(c => c.passed)).length,
      passedChecks: runs.reduce((sum, r) => sum + passCount(r.originalChecks), 0),
      totalChecks: runs.reduce((sum, r) => sum + r.originalChecks.length, 0),
    },
    revised: {
      allPassRuns: runs.filter(r => r.revisedChecks.every(c => c.passed)).length,
      passedChecks: runs.reduce((sum, r) => sum + passCount(r.revisedChecks), 0),
      totalChecks: runs.reduce((sum, r) => sum + r.revisedChecks.length, 0),
    },
  })
  return { all: total(results), orchestrated: total(results.filter(r => r.system === "orchestrated")), baseline: total(results.filter(r => r.system === "baseline")) }
}

function buildReport() {
  const inputs = snapshotInputs()
  const pack = CompactPackSchema.parse(readJson("data/packs/duplicates.json"))
  const truth = TruthRecordSchema.parse(readJson("data/packs/duplicates.truth.json"))
  const history = EvalReportSchema.parse(readJson("data/evals/live-report.json"))
  assert.equal(pack.variant, "duplicates")
  assert.equal(truth.variant, "duplicates")
  assert.equal(truth.seed, 422)
  assert.equal(pack.seed, truth.seed)
  assert.equal(pack.packSha256, PACK_HASH)
  assert(verifyPackIntegrity(pack), "Pack content-integrity check failed")
  assert.equal(history.tier, "live-model-evals")
  assert(history.generatedAt.startsWith(HISTORICAL_DATE))
  assert.equal(history.results.filter(r => r.variant === "duplicates").length, RUNS.length)

  const results = RUNS.map(run => {
    const tracePath = `data/evals/traces/${run.id}.json`
    const original = InvestigationRecordSchema.parse(readJson(tracePath))
    assert.equal(original.id, run.id)
    assert.equal(original.trace.runId, run.id)
    assert.equal(original.request.variant, "duplicates")
    assert.equal(original.request.system, run.system)
    assert.equal(original.trace.system, run.system)
    assert.equal(original.trace.executionMode, "recorded-model")
    assert.equal(original.trace.status, "completed")
    assert(original.trace.startedAt.startsWith(HISTORICAL_DATE))
    assert(original.trace.completedAt?.startsWith(HISTORICAL_DATE))
    assert.equal(original.packSha256, pack.packSha256)
    assert.equal(original.request.asOf, pack.asOf)
    assert(original.trace.totalToolCalls <= GRADE_OPTIONS.maxToolCalls)
    assert.equal(new Set(original.observations.map(o => o.id)).size, original.observations.length, `${run.id}: duplicate observation ID`)
    assert.equal(new Set(original.recommendations.map(r => r.id)).size, original.recommendations.length, `${run.id}: duplicate recommendation ID`)
    const matches = history.results.filter(r => r.runId === run.id)
    assert.equal(matches.length, 1)
    const historical = matches[0]!
    assert.equal(historical.variant, "duplicates")
    assert.equal(historical.system, run.system)
    assert.equal(historical.repetition, run.rep)
    assert.equal(historical.status, original.trace.status)
    assert.equal(historical.toolCalls, original.trace.totalToolCalls)
    assert.equal(historical.durationMs, original.trace.durationMs)
    equal(historical.usage, original.trace.totalUsage, `${run.id}: usage mismatch`)
    assert.equal(historical.allPassed, historical.checks.every(c => c.passed))
    const originalChecks = gradeInvestigationRun(original, truth, GRADE_OPTIONS)
    equal(originalChecks, historical.checks, `${run.id}: original grader mismatch; refuse to conflate grader drift with verifier change`)

    const low = rawInputs(original, false)
    const high = rawInputs(original, true)
    if (run.system === "orchestrated") assert.equal(low.missingFlags.length, 0)
    // The historical assembler initializes strengths, then the verifier determines them.
    const verify = (rawClaims: RawClaimInput[]) => verifyClaimsDeterministically({
      rawClaims,
      observations: structuredClone(original.observations),
      recommendations: original.recommendations.map(r => ({ ...structuredClone(r), strength: "proceed_with_caution" })),
      pack,
    })
    const revised = verify(low.rawClaims)
    const alternate = verify(high.rawClaims)
    // In this pinned verifier, raw QE affects only the per-claim causal-language gate.
    // The two extremes therefore suffice if the entire outputs are identical.
    equal(revised, alternate, `${run.id}: unrecorded QE flag changes output; exact replay is ambiguous`)
    const replayRecord: InvestigationRecord = {
      ...original,
      claims: revised.claims,
      recommendations: revised.recommendations,
      injectionFlags: revised.injectionFlags,
      verificationSummary: revised.summary,
    }
    const revisedChecks = gradeInvestigationRun(replayRecord, truth, GRADE_OPTIONS)
    equal(revisedChecks.map(c => c.checkId), originalChecks.map(c => c.checkId), `${run.id}: check identity/order differs`)
    equal(revised.claims.map(c => c.id), original.claims.map(c => c.id), `${run.id}: claim identity/order differs`)
    equal(revised.recommendations.map(r => r.id), original.recommendations.map(r => r.id), `${run.id}: recommendation identity/order differs`)
    const mix = original.observations.find(o => o.id === "obs-t3-mix")?.mixAdjusted
    const canary = original.observations.find(o => o.id === "obs-t5-canary")?.comparison
    assert(mix && canary, `${run.id}: missing required archived T3/T5 observations`)
    assert.equal(original.claims.filter(c => c.category === "mix_shift").length, 1)
    assert.equal(original.claims.find(c => c.category === "mix_shift")?.status, "supported")
    assert.equal(revised.claims.find(c => c.category === "mix_shift")?.status, "partially_supported")
    return {
      runId: run.id, system: run.system, repetition: run.rep, tracePath,
      originalTraceMetadata: {
        startedAt: original.trace.startedAt, completedAt: original.trace.completedAt,
        durationMs: original.trace.durationMs, status: original.trace.status,
        toolCalls: original.trace.totalToolCalls, usage: original.trace.totalUsage,
        modelConfig: original.trace.modelConfig, executionMode: original.trace.executionMode,
      },
      observationCount: original.observations.length,
      archivedEvidence: { mix, canary },
      rawClaimInputs: { unknownQuasiExperimentalClaimIds: low.missingFlags, testedAllFalseAndAllTrue: true, outputsIdentical: true, selected: low.rawClaims },
      originalVerification: original.verificationSummary, revisedVerification: revised.summary,
      originalInjectionFlags: original.injectionFlags, revisedInjectionFlags: revised.injectionFlags,
      claims: original.claims.map((before, i) => ({ before, after: revised.claims[i]! })),
      recommendations: original.recommendations.map((before, i) => ({ before, after: revised.recommendations[i]! })),
      originalChecks: historical.checks,
      originalRecomputedChecks: originalChecks,
      revisedChecks,
      originalGraderMatchesArchive: true,
      changedChecks: originalChecks.map((before, i) => ({ before, after: revisedChecks[i]! })).filter(({ before, after }) => !isDeepStrictEqual(before, after)),
    }
  })
  const totals = aggregate(results)
  // Acceptance guards are scoped to the pinned four-run fixture, not a new general rubric.
  equal(totals.all.original, { allPassRuns: 0, passedChecks: 31, totalChecks: 36 }, "Unexpected historical aggregate")
  equal(totals.all.revised, { allPassRuns: 3, passedChecks: 35, totalChecks: 36 }, "Unexpected revised aggregate")
  for (const r of results) {
    equal(r.claims.filter(c => c.before.status !== c.after.status).map(c => c.before.category), ["mix_shift"], `${r.runId}: unexpected claim-status drift`)
    equal(r.changedChecks.filter(c => c.before.passed !== c.after.passed).map(c => c.before.checkId), ["mix-shift-classification"], `${r.runId}: unexpected evaluation outcome drift`)
    equal(r.recommendations.filter(c => c.before.strength !== c.after.strength).map(c => [c.before.strength, c.after.strength]), [["proceed", "proceed_with_caution"]], `${r.runId}: unexpected recommendation drift`)
  }
  const remaining = results.flatMap(r => r.revisedChecks.filter(c => !c.passed).map(c => [r.runId, c.checkId]))
  equal(remaining, [["eval-duplicates-baseline-r1", "numbers-grounded"]], "Remaining failure changed")
  equal(snapshotInputs(), inputs, "An immutable input changed during replay")
  return {
    reportSchemaVersion: 1, reportVersion: VERSION, kind: "offline-regrade-not-live-evaluation",
    sourceCommit: SOURCE_COMMIT, historicalDate: HISTORICAL_DATE,
    historicalReportGeneratedAt: history.generatedAt, historicalModel: history.model, historicalReasoningEffort: history.reasoningEffort,
    pack: { variant: pack.variant, seed: pack.seed, sha256: pack.packSha256, contentIntegrityVerified: true },
    gradeOptions: GRADE_OPTIONS,
    execution: { mode: "native-typescript-imports", node: process.version, platform: process.platform, arch: process.arch, newInferenceCalls: 0, newTokens: 0, historicalUsageNotNewUsage: true, inputSchemasValidated: true, nativeTestSuiteRunByThisScript: false },
    tool: { path: "scripts/regrade-duplicates.ts", sha256: sha256(fs.readFileSync(import.meta.filename)) },
    inputs, aggregates: totals, results,
    limitations: [
      "Four archived synthetic duplicates runs only; not a rerun of model inference, not a general performance estimate, and not a new 28-run suite result.",
      "Archived observations are preserved, including their order, query assumptions, values, and source freshness; query engine, tool execution, and original prose are not regenerated.",
      "Baseline proposals omit original isQuasiExperimental. All missing flags are tested false and true; equal full verification outputs establish invariance for this pinned implementation. The originally verified flag is not treated as raw model output.",
      "Recommendations are re-gated, not rewritten. Original trace events, approval decisions, hypotheses, and graph remain historical; no revised live investigation record is emitted.",
      "Current numeric verifier is used as-is, so reason text may change independently of the mix rule; the original numeric failure remains.",
      "The grader checks existing deterministic assertions, not all qualitative synthesis quality or causal validity. Historical latency, budget and usage remain descriptive of the original runs.",
      "No model calls, no deployment, no historical report or trace writes. Native test suite is a separate command. Output intentionally omits a wall-clock generation timestamp for reproducible bytes on the same runtime.",
    ],
  }
}

type Report = ReturnType<typeof buildReport>
function markdown(report: Report) {
  const a = report.aggregates.all
  const lines = [
    "# Fieldwork duplicates offline regrade (native v1)", "",
    `Source commit: \`${report.sourceCommit}\`. Archived report: ${report.historicalReportGeneratedAt}. Seed: ${report.pack.seed}.`, "",
    "This is a separate deterministic replay, not a new live evaluation. Historical artifacts are preserved.", "",
    "| Run | Checks before | Checks after | All pass after |", "|---|---:|---:|---|",
    ...report.results.map(r => `| ${r.runId} | ${passCount(r.originalChecks)}/${r.originalChecks.length} | ${passCount(r.revisedChecks)}/${r.revisedChecks.length} | ${r.revisedChecks.every(c => c.passed) ? "yes" : "no"} |`),
    `| Total | ${a.original.passedChecks}/${a.original.totalChecks} | ${a.revised.passedChecks}/${a.revised.totalChecks} | ${a.revised.allPassRuns}/${a.runs} runs |`, "",
    "## Claim and recommendation changes", "",
    "| Run | Claim / recommendation | Before | After |", "|---|---|---|---|",
    ...report.results.flatMap(r => [
      ...r.claims.filter(c => c.before.status !== c.after.status).map(c => `| ${r.runId} | ${c.before.id} | ${c.before.status} | ${c.after.status} |`),
      ...r.recommendations.filter(c => c.before.strength !== c.after.strength).map(c => `| ${r.runId} | ${c.before.id} | ${c.before.strength} | ${c.after.strength} |`),
    ]), "", "## Remaining failed checks", "",
    ...report.results.flatMap(r => r.revisedChecks.filter(c => !c.passed).map(c => `- ${r.runId}: ${c.checkId}: ${c.detail}`)), "",
    "## Reproducibility and limitations", "",
    `- Node ${report.execution.node}; ${report.execution.platform}/${report.execution.arch}.`,
    "- All pinned input Git blob IDs checked; SHA-256 hashes and complete before/after verification and check details are in report.json.",
    "- Original grader matched the archived result for every run. Full verifier outputs are invariant to missing baseline proposal flags.",
    ...report.limitations.map(l => `- ${l}`), "",
  ]
  return lines.join("\n")
}

function main() {
  const args = process.argv.slice(2)
  assert(args.length === 0 || (args.length === 1 && args[0] === "--verify-existing"), "Usage: pnpm exec tsx scripts/regrade-duplicates.ts [--verify-existing]")
  assert(Number(process.versions.node.split(".")[0]) >= 24, "Use the repository's Node >=24 requirement")
  const report = buildReport()
  const files = { "report.json": json(report), "report.md": markdown(report) }
  const dir = path.join(REPORT_PARENT, VERSION)
  // Refuse symlinked output parents, including ancestors below the repository root.
  let parent = ROOT
  for (const part of ["data", "evals", "offline"]) {
    parent = path.join(parent, part)
    if (!fs.existsSync(parent)) {
      assert(args[0] !== "--verify-existing", `Missing output parent: ${parent}`)
      fs.mkdirSync(parent)
    }
    const stat = fs.lstatSync(parent)
    assert(stat.isDirectory() && !stat.isSymbolicLink(), `Unsafe output parent: ${parent}`)
  }
  if (args[0] === "--verify-existing") {
    const stat = fs.lstatSync(dir)
    assert(stat.isDirectory() && !stat.isSymbolicLink(), "Unsafe report directory")
    for (const [name, contents] of Object.entries(files)) {
      const target = path.join(dir, name)
      assert(fs.lstatSync(target).isFile(), `Unsafe output file: ${target}`)
      equal(fs.readFileSync(target, "utf8"), contents, `Existing report differs: ${name}`)
    }
    console.log(`Verified byte-identical native report: ${dir}`)
  } else {
    // Exclusive directory creation prevents overwriting any report, even on rerun.
    fs.mkdirSync(dir)
    for (const [name, contents] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), contents, { flag: "wx" })
    console.log(`Saved native report: ${dir}`)
  }
  console.log(`Regraded ${report.aggregates.all.runs} archived runs: ${report.aggregates.all.original.passedChecks}/${report.aggregates.all.original.totalChecks} -> ${report.aggregates.all.revised.passedChecks}/${report.aggregates.all.revised.totalChecks}; no model calls.`)
}

try { main() } catch (error) {
  console.error(error)
  process.exitCode = 1
}
