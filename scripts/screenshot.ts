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
      fullPage?: boolean
      beforeShot?: (page: import("@playwright/test").Page) => Promise<void>
    }[] = [
      {
        name: "landing-1440-light.png",
        url: "/",
        viewport: { width: 1440, height: 900 },
        theme: "light",
        fullPage: true,
      },
      {
        name: "workspace-1440-dark.png",
        url: "/investigation/main-orchestrated?node=obs-t5-canary",
        viewport: { width: 1440, height: 900 },
        theme: "dark",
        beforeShot: async (page) => {
          await page.waitForFunction(() => {
            const node = document.querySelector('[data-node-id="obs-t5-canary"]')
            return (node?.getBoundingClientRect().width ?? 0) > 130
          })
          await page.locator(".fw-ws-grid").evaluate((grid) => grid.scrollIntoView())
          await page.getByRole("complementary", { name: /Evidence inspector/i }).waitFor()
        },
      },
      {
        name: "evaluations-1440-light.png",
        url: "/evaluations",
        viewport: { width: 1440, height: 900 },
        theme: "light",
        fullPage: true,
        beforeShot: async (page) => {
          await page.getByRole("button", { name: "Reverse the direction" }).click()
          await page.getByText("Not supported by this observation.").waitFor()
        },
      },
    ]

    for (const cap of captures) {
      const context = await browser.newContext({
        viewport: cap.viewport,
        reducedMotion: "reduce",
      })
      const page = await context.newPage()
      await page.addInitScript((t) => {
        localStorage.setItem("fieldwork-theme", t)
      }, cap.theme)
      await page.goto(`${BASE}${cap.url}`, { waitUntil: "networkidle" })
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      if (cap.beforeShot) await cap.beforeShot(page)
      const dest = path.join(outDir, cap.name)
      await page.screenshot({ path: dest, fullPage: Boolean(cap.fullPage) })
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
