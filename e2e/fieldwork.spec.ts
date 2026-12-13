import { test, expect } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

test.describe("Fieldwork desktop end-to-end flows", () => {
  test("landing page loads computed drop and weekly chart without console errors", async ({
    page,
  }) => {
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(e.message))

    await page.goto("/")
    await expect(
      page.getByRole("heading", { level: 1 })
    ).toContainText("Onboarding completion fell after v4.18")
    await expect(page.getByText("Computed from seeded Kestrel telemetry:")).toBeVisible()
    await expect(page.getByText("Synthetic · Kestrel")).toBeVisible()

    // Toggle data table on weekly chart
    await page.getByRole("button", { name: "Show data table" }).click()
    await expect(page.getByRole("table")).toBeVisible()
    expect(errors).toEqual([])
  })

  test("recorded workspace supports playback scrubbing, node inspection, counterfactual toggles, and deep links", async ({
    page,
  }) => {
    await page.goto("/investigation/main-orchestrated")
    await expect(page.locator(".fw-canvas-stage")).toBeVisible()
    await expect(page.getByText(/Recorded run · gpt-6\.2-sol/)).toBeVisible()

    const initialCount = Number(
      await page.locator(".fw-canvas-stage").getAttribute("data-visible-node-count")
    )
    expect(initialCount).toBeGreaterThan(8)

    // Scrub slider down to seq 0 and verify visible node count decreases cleanly
    const scrubber = page.locator("#fw-trace-scrubber")
    await scrubber.fill("0")
    await scrubber.dispatchEvent("input")
    const atZeroCount = Number(
      await page.locator(".fw-canvas-stage").getAttribute("data-visible-node-count")
    )
    expect(atZeroCount).toBeLessThan(initialCount)

    // Step forward and back
    await page.getByRole("button", { name: "Next: step forward one event" }).click()
    await page.getByRole("button", { name: "Prev: step backward one event" }).click()

    // Restore full graph by clicking Replay then scrubbing to max
    const maxVal = (await scrubber.getAttribute("max")) ?? "100"
    await scrubber.fill(maxVal)
    await scrubber.dispatchEvent("input")

    // Select an observation node (obs-t5-canary) and verify inspector displays SQL & denominators
    await page.getByLabel("Search graph nodes").fill("obs-t5-canary")
    const t5Node = page.locator('[data-node-id="obs-t5-canary"]')
    await t5Node.dispatchEvent("click")
    await page.getByLabel("Search graph nodes").fill("")
    const inspector = page.getByRole("complementary", { name: /Evidence inspector/i })
    await expect(inspector).toContainText("SQL EQUIVALENT")
    await expect(inspector).toContainText("95% Newcombe CI")

    // Open Challenge tab, exclude Deployments & feature flags -> release_regression becomes insufficient_evidence
    await page.getByRole("tab", { name: "Challenge" }).click()
    await page.getByLabel("Include Deployments & feature flags").uncheck()
    await expect(page.getByRole("status")).toContainText("insufficient evidence")
    await expect(page.getByRole("status")).toContainText("withhold")

    // Disable signup deduplication alone -> T1 denominator changes, release regression stays supported
    await page.getByLabel("Include Deployments & feature flags").check()
    await page.getByLabel("Deduplicate signup events by account").uncheck()
    await expect(page.getByRole("status")).toContainText("T1 post completion")
    await expect(page.getByText(/Recorded claim prose reflects the baseline/)).toBeVisible()
    await expect(page.getByRole("status")).not.toContainText("proceed → withhold")

    // Changing completion window to 7 days recalculates T1 without falsely withholding
    await page.locator("#fw-cf-window").selectOption("7")
    await expect(page.getByRole("status")).toContainText("T1 post completion")
    await expect(page.getByRole("status")).not.toContainText("proceed → withhold")
    await page.locator("#fw-cf-window").selectOption("14")

    // Re-exclude deployments_flags for deep-link reload check
    await page.getByLabel("Include Deployments & feature flags").uncheck()
    await expect(page.getByRole("status")).toContainText("insufficient evidence")
    await expect(page.getByRole("status")).toContainText("withhold")

    // Verify URL deep link restores counterfactual state after reload
    const deepUrl = page.url()
    expect(deepUrl).toContain("cf=")
    expect(deepUrl).toContain("node=obs-t5-canary")
    await page.goto(deepUrl)
    await expect(page.getByRole("status")).toContainText("insufficient evidence")
  })

  test("decision-led entry opens real evidence and withholds when rollout records are removed", async ({ page }) => {
    await page.goto("/")
    await page.getByRole("link", { name: "Investigate the drop" }).click()
    const brief = page.getByRole("region", { name: "Prepare an Entra-only redirect fallback" })
    await expect(brief).toContainText("22.9%")
    await expect(brief).toContainText("64.9%")
    await brief.getByRole("button", { name: "Inspect this comparison" }).press("Enter")
    await expect(page.getByRole("complementary", { name: /Evidence inspector/i })).toContainText("95% Newcombe CI")
    await brief.getByRole("button", { name: "Remove rollout evidence" }).press("Enter")
    const hold = page.getByRole("region", { name: "Hold for more evidence" })
    await expect(hold).toContainText("Rollout comparison unavailable.")
    await page.reload()
    await expect(hold).toBeVisible()
    await hold.getByRole("button", { name: "Restore rollout evidence" }).press("Enter")
    await expect(brief).toContainText("22.9%")
    await expect(page).not.toHaveURL(/cf=/)
    await page.getByRole("tab", { name: "Trace" }).click()
    await expect(page.getByText(/original verifier recorded/i)).toContainText("withhold")
    await expect(page.getByText(/original verifier recorded/i)).toContainText("proceed")
    await page.getByRole("tab", { name: "Trace" }).press("ArrowRight")
    await expect(page.getByRole("tab", { name: "Challenge", selected: true })).toBeFocused()
    await expect(page.getByRole("tabpanel", { name: "Challenge" })).toBeVisible()
  })

  test("walks from measured observations to the graph without promoting an unrelated claim", async ({ page }) => {
    await page.goto("/investigation/main-orchestrated")
    const path = page.getByRole("region", { name: "Why not roll back everything?" })
    await expect(path.getByRole("button", { name: /The drop/ })).toContainText("−9.1 pp")
    await path.getByRole("button", { name: /The mix/ }).click()
    await expect(path.getByText(/remaining after adjustment/)).toContainText("−3.9 pp")
    await path.getByRole("button", { name: /The rollout/ }).press("Enter")
    await expect(path.getByText(/95% interval/)).toContainText("−59.1 pp")
    await path.getByRole("button", { name: "Open in evidence inspector" }).click()
    await expect(page.getByRole("complementary", { name: "Evidence inspector" })).toContainText("SQL EQUIVALENT")
    const selected = page.locator('[data-node-id="obs-t5-canary"]')
    await expect.poll(() => selected.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(130)
    await page.getByRole("button", { name: "Fit view", exact: true }).click()
    const beforeZoom = await selected.evaluate((element) => element.getBoundingClientRect().width)
    await page.getByRole("button", { name: "Zoom to selection" }).click()
    await expect.poll(() => selected.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(beforeZoom * 1.5)

    const scrubber = page.getByRole("slider", { name: "Scrub execution event sequence" })
    await scrubber.fill("0")
    await expect(page.getByRole("complementary", { name: "Evidence inspector" })).not.toContainText("SQL EQUIVALENT")
    await page.getByRole("button", { name: "Remove rollout evidence" }).click()
    await expect(path.getByRole("button", { name: /The rollout/ })).toContainText("Unavailable")
    await expect(path.getByText("No result under the current evidence settings.")).toBeVisible()

    await page.getByRole("tab", { name: "Challenge" }).click()
    await page.getByLabel("Check a competing explanation").selectOption("mix_shift")
    await expect(page.getByText("Checking a different explanation does not change what evidence the recorded recommendation requires.")).toBeVisible()
    await expect(page.getByRole("status")).toContainText("proceed → withhold")
  })

  test("the public verifier lab rejects reversed direction without contacting a model", async ({ page }) => {
    const apiCalls: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST") apiCalls.push(request.url())
    })
    await page.goto("/evaluations")
    const lab = page.getByRole("region", { name: "Make one number lie" })
    await lab.getByRole("button", { name: "Correct decline" }).click()
    await expect(lab.getByRole("status")).toContainText("Matches the cited numbers")
    await lab.getByRole("button", { name: "Reverse the direction" }).press("Enter")
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await lab.getByRole("button", { name: "Reverse the groups" }).click()
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await expect(lab.getByRole("status")).toContainText("42.0 pp")
    await lab.getByRole("button", { name: "Swap the units" }).click()
    await expect(lab.getByRole("status")).toContainText("42.0%")
    await lab.getByRole("button", { name: "Change the denominator" }).click()
    await expect(lab.getByRole("status")).toContainText("8/37")
    await lab.getByRole("button", { name: "Pair with other arm" }).click()
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await expect(lab.getByRole("status")).toContainText("22.9% (24/37)")
    await lab.getByRole("button", { name: "Assign other arm" }).click()
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await expect(lab.getByRole("status")).toContainText("64.9% (24/37)")
    await lab.getByRole("textbox", { name: "Claim to check" }).fill("The rollout was dramatic.")
    await lab.getByRole("button", { name: "Check the claim" }).press("Enter")
    await expect(lab.getByRole("status")).toContainText("No checkable number found")
    expect(apiCalls).toEqual([])
  })

  test("live mode page cleanly communicates preview-only state when API is unconfigured", async ({
    page,
  }) => {
    await page.goto("/live")
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Run a live investigation"
    )
    await expect(page.getByText(/Preview mode \(public replay only\)/)).toBeVisible()
    await expect(page.getByRole("button", { name: "Start live investigation" })).toHaveCount(0)
    await expect(page.getByRole("link", { name: "Live Mode" })).toHaveCount(0)
  })

  test("passes axe-core accessibility audit in both light and dark themes", async ({
    page,
  }) => {
    await page.goto("/")
    await expect(page.getByText("Computed from seeded Kestrel telemetry:")).toBeVisible()

    const lightAudit = await new AxeBuilder({ page })
      .disableRules(["color-contrast"]) // contrast explicitly checked separately below on key pages
      .analyze()
    expect(lightAudit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([])

    // Full strict axe check including color-contrast on landing in light mode
    const lightFull = await new AxeBuilder({ page }).analyze()
    expect(
      lightFull.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])

    // Toggle dark theme, reload to verify persistence, and re-audit
    await page.getByRole("button", { name: /Switch to dark theme/i }).click()
    await expect(page.locator("html")).toHaveClass(/dark/)
    await page.reload()
    await expect(page.locator("html")).toHaveClass(/dark/)
    await expect(page.getByText("Computed from seeded Kestrel telemetry:")).toBeVisible()
    const darkFull = await new AxeBuilder({ page }).analyze()
    expect(
      darkFull.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])

    // Also audit Narrative view, Canvas view, and Evaluations in dark theme
    await page.goto("/investigation/main-orchestrated?view=narrative")
    await expect(page.getByText("1 · Operational Question")).toBeVisible()
    const narAudit = await new AxeBuilder({ page }).analyze()
    expect(
      narAudit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])

    await page.goto("/investigation/main-orchestrated?view=canvas")
    await expect(page.locator(".fw-canvas-stage")).toBeVisible()
    const canvasAudit = await new AxeBuilder({ page }).analyze()
    expect(
      canvasAudit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])

    await page.goto("/evaluations")
    await expect(page.getByRole("region", { name: "Make one number lie" })).toBeVisible()
    const evalAudit = await new AxeBuilder({ page }).analyze()
    expect(
      evalAudit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])
  })
})
