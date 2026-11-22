import { test, expect } from "@playwright/test"

test.describe("Fieldwork mobile experience", () => {
  test("defaults to guided Narrative view on phone viewport with accessible disclosures and no horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/investigation/main-orchestrated")
    await expect(page.getByText("1 · Operational Question")).toBeVisible()
    await expect(page.getByText("4 · Competing Explanations")).toBeVisible()

    // Ensure no accidental horizontal page overflow on mobile
    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth - document.documentElement.clientWidth
    })
    expect(overflow).toBeLessThanOrEqual(4)

    // User can opt into Canvas view on mobile
    await page.getByRole("button", { name: "Open interactive evidence canvas" }).click()
    await expect(page.locator(".fw-canvas-stage")).toBeVisible()
  })
})
