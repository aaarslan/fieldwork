import fs from "node:fs"
import path from "node:path"
import { VARIANT_ID_VALUES } from "@/domain/schemas"
import { generatePackAndTruth } from "@/data/generator"

const root = path.resolve(import.meta.dirname, "..")
const packsDir = path.join(root, "data", "packs")
const publicDataDir = path.join(root, "public", "data")

fs.mkdirSync(packsDir, { recursive: true })
fs.mkdirSync(publicDataDir, { recursive: true })

for (const variant of VARIANT_ID_VALUES) {
  const { pack, truth } = generatePackAndTruth(variant)
  const packJson = `${JSON.stringify(pack)}\n`
  const truthJson = `${JSON.stringify(truth, null, 2)}\n`

  fs.writeFileSync(path.join(packsDir, `${variant}.json`), packJson, "utf8")
  fs.writeFileSync(
    path.join(packsDir, `${variant}.truth.json`),
    truthJson,
    "utf8"
  )

  if (variant === "main") {
    fs.writeFileSync(
      path.join(publicDataDir, "main.json"),
      packJson,
      "utf8"
    )
  }

  console.log(
    `generated ${variant}: accounts=${pack.accounts.account_id.length}, events=${pack.events.event_id.length}, tickets=${pack.supportTickets.length}, sha256=${pack.packSha256.slice(0, 12)}`
  )
}
