import fs from "node:fs"
import path from "node:path"
import { spawn } from "node:child_process"
import { chromium } from "@playwright/test"

const root = path.resolve(import.meta.dirname, "..")
const outDir = process.env.FIELDWORK_SCREENSHOTS ?? path.join(root, "docs", "screenshots")
fs.mkdirSync(outDir, { recursive: true })

const PORT = 4183
const BASE = `http://127.0.0.1:${PORT}`

async function waitForServer(url: string, timeoutMs = 15_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms`)
}

async function main() {
  const server = spawn(
    "pnpm",
    ["preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    { cwd: root, stdio: "ignore" }
  )

  try {
    await waitForServer(BASE)
    const browser = await chromium.launch()

    const captures: {
      name: string
      url: string
      viewport: { width: number; height: number }
      theme: "light" | "dark"
      beforeShot?: (page: import("@playwright/test").Page) => Promise<void>
    }[] = [
      {
        name: "landing-1440-light.png",
        url: "/",
        viewport: { width: 1440, height: 900 },
        theme: "light",
      },
      {
        name: "landing-1440-dark.png",
        url: "/",
        viewport: { width: 1440, height: 900 },
        theme: "dark",
      },
      {
        name: "workspace-1440-light.png",
        url: "/investigation/main-orchestrated?node=obs-t5-canary",
        viewport: { width: 1440, height: 900 },
        theme: "light",
      },
      {
        name: "workspace-1440-dark.png",
        url: "/investigation/main-orchestrated?node=obs-t5-canary",
        viewport: { width: 1440, height: 900 },
        theme: "dark",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: "Fit view", exact: true }).click()
          await page.locator(".fw-ws-grid").evaluate((grid) => grid.scrollIntoView())
          await page.getByRole("complementary", { name: "Evidence inspector" }).waitFor()
        },
      },
      {
        name: "zoomed-evidence-1440-dark.png",
        url: "/investigation/main-orchestrated?node=obs-t5-canary",
        viewport: { width: 1440, height: 900 },
        theme: "dark",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: "Zoom to selection" }).click()
          await page.waitForFunction(() => {
            const node = document.querySelector('[data-node-id="obs-t5-canary"]')
            return (node?.getBoundingClientRect().width ?? 0) > 160
          })
          await page.locator(".fw-ws-grid").evaluate((grid) => grid.scrollIntoView())
        },
      },
      {
        name: "workspace-1024-light.png",
        url: "/investigation/main-orchestrated?node=rec-1",
        viewport: { width: 1024, height: 768 },
        theme: "light",
      },
      {
        name: "challenge-1440-light.png",
        url: "/investigation/main-orchestrated",
        viewport: { width: 1440, height: 900 },
        theme: "light",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: "Remove rollout evidence" }).click()
          await page.getByRole("heading", { name: "Hold for more evidence" }).waitFor()
        },
      },
      {
        name: "evidence-path-1440-light.png",
        url: "/investigation/main-orchestrated",
        viewport: { width: 1440, height: 900 },
        theme: "light",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: /The rollout/ }).click()
          await page.getByText(/95% interval/).first().waitFor()
        },
      },
      {
        name: "evidence-path-390-dark.png",
        url: "/investigation/main-orchestrated",
        viewport: { width: 390, height: 844 },
        theme: "dark",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: /The control/ }).click()
          await page.getByRole("region", { name: "Why not roll back everything?" }).evaluate((section) => section.scrollIntoView())
        },
      },
      {
        name: "evaluations-1440-light.png",
        url: "/evaluations",
        viewport: { width: 1440, height: 900 },
        theme: "light",
        beforeShot: async (page) => {
          await page.getByRole("button", { name: "Reverse the direction" }).click()
          await page.getByText("Not supported by this observation.").waitFor()
        },
      },
      {
        name: "mobile-390-light.png",
        url: "/investigation/main-orchestrated",
        viewport: { width: 390, height: 844 },
        theme: "light",
      },
      {
        name: "mobile-390-dark.png",
        url: "/investigation/main-orchestrated",
        viewport: { width: 390, height: 844 },
        theme: "dark",
      },
    ]

    for (const cap of captures) {
      const context = await browser.newContext({ viewport: cap.viewport })
      const page = await context.newPage()
      await page.addInitScript((t) => {
        localStorage.setItem("fieldwork-theme", t)
      }, cap.theme)
      await page.goto(`${BASE}${cap.url}`, { waitUntil: "networkidle" })
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      if (cap.beforeShot) await cap.beforeShot(page)
      const dest = path.join(outDir, cap.name)
      await page.screenshot({ path: dest, fullPage: cap.name.startsWith("landing") || cap.name.startsWith("evaluations") })
      console.log(`captured ${cap.name}`)
      await context.close()
    }

    await browser.close()
  } finally {
    server.kill("SIGTERM")
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
