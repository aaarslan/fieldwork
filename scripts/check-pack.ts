import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { CompactPackSchema, VARIANT_ID_VALUES } from "@/domain/schemas"
import { verifyPackIntegrity } from "@/data/pack"
import { generatePackAndTruth } from "@/data/generator"

const root = path.resolve(import.meta.dirname, "..")
const packsDir = path.join(root, "data", "packs")
const publicMainPath = path.join(root, "public", "data", "main.json")

let failed = false

for (const variant of VARIANT_ID_VALUES) {
  const diskPath = path.join(packsDir, `${variant}.json`)
  const diskBytes = fs.readFileSync(diskPath, "utf8")
  const parsed = CompactPackSchema.parse(JSON.parse(diskBytes))

  if (!verifyPackIntegrity(parsed)) {
    console.error(`FAIL integrity hash mismatch on ${variant}`)
    failed = true
  }

  const { pack: regen } = generatePackAndTruth(variant)
  const regenBytes = `${JSON.stringify(regen)}\n`
  if (regenBytes !== diskBytes) {
    console.error(`FAIL non-deterministic regeneration on ${variant}`)
    failed = true
  }

  if (variant === "main") {
    const publicBytes = fs.readFileSync(publicMainPath, "utf8")
    if (publicBytes !== diskBytes) {
      console.error(`FAIL public/data/main.json differs from data/packs/main.json`)
      failed = true
    }
    const gz = zlib.gzipSync(Buffer.from(publicBytes))
    const gzKb = (gz.length / 1024).toFixed(1)
    console.log(
      `main pack sha256=${parsed.packSha256} raw=${(publicBytes.length / 1024).toFixed(1)}KB gzip=${gzKb}KB`
    )
    if (gz.length >= 450 * 1024) {
      console.error(`FAIL gzip size ${gz.length} >= 450KB limit`)
      failed = true
    }
  }
}

if (failed) {
  process.exit(1)
}
console.log("All data packs verified deterministic and within budget.")
