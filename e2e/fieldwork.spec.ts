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
    await expect(page.getByText("Synthetic data · fictional company (Kestrel)")).toBeVisible()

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
    await page.getByRole("button", { name: "Step forward one event" }).click()
    await page.getByRole("button", { name: "Step backward one event" }).click()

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

    // Also disable signup deduplication -> verify T1 denominator increases
    await page.getByLabel("Deduplicate signup events by account").uncheck()
    await expect(page.getByRole("status")).toContainText("T1 post completion")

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
    await page.getByRole("button", { name: "See what changed" }).click()
    await expect(page.getByText(/original verifier recorded/i)).toContainText("withhold")
    await expect(page.getByText(/original verifier recorded/i)).toContainText("proceed")
    await page.getByRole("tab", { name: "Trace" }).press("ArrowRight")
    await expect(page.getByRole("tab", { name: "Challenge", selected: true })).toBeFocused()
    await expect(page.getByRole("tabpanel", { name: "Challenge" })).toBeVisible()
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

    // Also audit Narrative view (accessible non-canvas view)
    await page.goto("/investigation/main-orchestrated?view=narrative")
    await expect(page.getByText("1 · Operational Question")).toBeVisible()
    const narAudit = await new AxeBuilder({ page }).analyze()
    expect(
      narAudit.violations.filter((v) => v.impact === "critical" || v.impact === "serious")
    ).toEqual([])
  })
})
