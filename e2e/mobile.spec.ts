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
