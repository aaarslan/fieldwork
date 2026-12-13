import { test, expect } from "@playwright/test"

test.describe("Fieldwork mobile experience", () => {
  test("defaults to guided Narrative view on phone viewport with accessible disclosures and no horizontal overflow", async ({
    page,
  }) => {
    const graphRequests: string[] = []
    page.on("request", (request) => {
      if (/\/GraphCanvas-[\w-]+\.js$/.test(request.url())) graphRequests.push(request.url())
    })
    await page.goto("/investigation/main-orchestrated")
    await expect(page.getByText("1 · Operational Question")).toBeVisible()
    await expect(page.getByText("4 · Competing Explanations")).toBeVisible()

    const path = page.getByRole("region", { name: "Why not roll back everything?" })
    await path.getByRole("button", { name: /The control/ }).click()
    await expect(path.getByText(/95% interval/)).toContainText("−3.7 pp")
    await page.getByRole("button", { name: "Remove rollout evidence" }).click()
    await expect(page.getByRole("heading", { name: "Hold for more evidence" })).toBeVisible()
    await expect(page.getByText("Approval unavailable:")).toBeVisible()
    await page.getByRole("button", { name: "Restore rollout evidence" }).click()
    await expect(page.getByRole("heading", { level: 2, name: "Prepare an Entra-only redirect fallback" })).toBeVisible()

    // Ensure no accidental horizontal page overflow on mobile
    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })
    expect(overflow).toBeLessThanOrEqual(4)

    expect(graphRequests).toHaveLength(0)

    // User can opt into Canvas view on mobile
    await page.getByRole("button", { name: "Open interactive evidence canvas" }).click()
    await expect(page.locator(".fw-canvas-stage")).toBeVisible()
    expect(graphRequests).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(4)

    // Charts tab SVGs stay contained inside the mobile viewport width
    await page.getByRole("tab", { name: "Charts" }).click()
    const chartSvgs = page.locator(".fw-charts-grid svg")
    await expect(chartSvgs).toHaveCount(3)
    const viewportW = page.viewportSize()!.width
    const maxSvgWidth = await chartSvgs.evaluateAll((svgs) =>
      Math.max(...svgs.map((svg) => svg.getBoundingClientRect().width))
    )
    expect(maxSvgWidth).toBeLessThanOrEqual(viewportW)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(4)
  })

  test("verifier lab rejects misattributed arm pairs and reversed groups on phone without overflow", async ({
    page,
  }) => {
    await page.goto("/evaluations")
    const lab = page.getByRole("region", { name: "Make one number lie" })
    await lab.getByRole("button", { name: "Assign other arm" }).click()
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await expect(lab.getByRole("status")).toContainText("64.9% (24/37)")
    await lab.getByRole("button", { name: "Reverse the groups" }).click()
    await expect(lab.getByRole("status")).toContainText("Not supported by this observation")
    await expect(lab.getByRole("status")).toContainText("42.0 pp")
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow).toBeLessThanOrEqual(4)
  })
})

test("workspace selects reserve room for their chevrons at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto("/investigation/main-orchestrated")
  await expect(page.getByLabel("Select recorded run")).toBeVisible()

  async function expectInset(id: string) {
    const control = page.locator(id)
    await expect(control).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    const layout = await control.evaluate((select: HTMLSelectElement) => {
      const style = getComputedStyle(select)
      const canvas = document.createElement("canvas").getContext("2d")!
      canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const labelWidth = canvas.measureText(select.selectedOptions[0]!.label.trim()).width
      const paddingStart = parseFloat(style.paddingInlineStart)
      const paddingEnd = parseFloat(style.paddingInlineEnd)
      return {
        appearance: style.appearance,
        paddingEnd,
        textFits: labelWidth <= select.clientWidth - paddingStart - paddingEnd + 1,
      }
    })
    expect(layout.appearance).toBe("none")
    expect(layout.paddingEnd).toBeGreaterThanOrEqual(32)
    expect(layout.textFits).toBe(true)
  }

  await expectInset("#fw-run-select")
  await page.getByRole("tab", { name: "Canvas" }).click()
  await expectInset("#fw-type-filter")
  await expectInset("#fw-speed")
  await page.getByLabel("Speed").selectOption("4")
  await expectInset("#fw-speed")

  await page.getByRole("tab", { name: "Challenge" }).click()
  for (const [id, option] of [
    ["#fw-cf-window", "7"],
    ["#fw-cf-period", "2"],
    ["#fw-cf-primary", "pricing_or_checklist_red_herring"],
  ]) {
    await expectInset(id)
    await page.locator(id).selectOption(option)
    await expectInset(id)
  }

  await page.emulateMedia({ forcedColors: "active" })
  await expect(page.locator("#fw-cf-period")).toHaveCSS("appearance", "auto")
  await expect(page.locator("#fw-cf-period")).toHaveCSS("background-image", "none")
})
