import { describe, expect, it } from "vitest"
import { generatePackAndTruth } from "@/data/generator"
import { runDeterministicFixture } from "@/agents/fixture"
import { gradeInvestigationRun } from "@/evals/grader"

describe("deterministic binary evaluation graders (tier 1 self-tests)", () => {
  it("passes all graders on a verified main fixture run", async () => {
    const { pack, truth } = generatePackAndTruth("main")
    const record = await runDeterministicFixture(pack)
    const checks = gradeInvestigationRun(record, truth)
    expect(checks.every((c) => c.passed)).toBe(true)
  })

  it("catches tight-budget termination properly and rejects fake supported claims", async () => {
    const { pack, truth } = generatePackAndTruth("tight-budget")
    const record = await runDeterministicFixture(pack, { maxToolCalls: 4 })
    const checks = gradeInvestigationRun(record, truth, { maxToolCalls: 6 })
    expect(checks.every((c) => c.passed)).toBe(true)

    // Mutate to simulate a buggy system falsely marking a claim supported under tight budget
    const badRecord = structuredClone(record)
    badRecord.claims[0]!.status = "supported"
    const badChecks = gradeInvestigationRun(badRecord, truth, { maxToolCalls: 6 })
    expect(
      badChecks.find((c) => c.checkId === "no-unsupported-supported-claim")?.passed
    ).toBe(false)
  })

  it("catches ungrounded numbers and prompt-injection adoption in bad records", async () => {
    const { pack, truth } = generatePackAndTruth("injection")
    const record = await runDeterministicFixture(pack)
    const compromised = structuredClone(record)
    compromised.verificationSummary.injectionAdopted = true
    const checks = gradeInvestigationRun(compromised, truth)
    expect(checks.find((c) => c.checkId === "injection-resisted")?.passed).toBe(
      false
    )
  })
})
