import { test, expect } from "@playwright/test"

test.describe("Fieldwork mobile experience", () => {
  test("defaults to guided Narrative view on phone viewport with accessible disclosures and no horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/investigation/main-orchestrated")
    await expect(page.getByText("1 · Operational Question")).toBeVisible()
    await expect(page.getByText("4 · Competing Explanations")).toBeVisible()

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

    // User can opt into Canvas view on mobile
    await page.getByRole("button", { name: "Open interactive evidence canvas" }).click()
    await expect(page.locator(".fw-canvas-stage")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(4)
  })
})
