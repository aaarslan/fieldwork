import { describe, expect, it } from "vitest"
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import {
  CompactPackSchema,
  TruthRecordSchema,
  VARIANT_ID_VALUES,
} from "@/domain/schemas"
import { generatePackAndTruth } from "@/data/generator"
import { verifyPackIntegrity } from "@/data/pack"
import { sha256Hex } from "@/data/prng"

describe("deterministic synthetic data packs", () => {
  it("matches Node crypto SHA-256 identically", () => {
    const samples = [
      "",
      "kestrel-fieldwork-418",
      JSON.stringify({ a: 1, b: ["x", "y"] }),
    ]
    for (const s of samples) {
      const expected = createHash("sha256").update(s, "utf8").digest("hex")
      expect(sha256Hex(s)).toBe(expected)
    }
  })

  it("regenerates byte-identical packs across all seven variants", () => {
    for (const variant of VARIANT_ID_VALUES) {
      const first = generatePackAndTruth(variant)
      const second = generatePackAndTruth(variant)
      expect(JSON.stringify(first.pack)).toBe(JSON.stringify(second.pack))
      expect(JSON.stringify(first.truth)).toBe(JSON.stringify(second.truth))
      expect(CompactPackSchema.parse(first.pack)).toBeTruthy()
      expect(TruthRecordSchema.parse(first.truth)).toBeTruthy()
      expect(verifyPackIntegrity(first.pack)).toBe(true)
    }
  })

  it("ships compact public main pack under 450KB gzip and excludes truth files from public/", () => {
    const root = path.resolve(import.meta.dirname, "..")
    const publicPack = path.join(root, "public", "data", "main.json")
    const bytes = fs.readFileSync(publicPack, "utf8")
    const gz = zlib.gzipSync(Buffer.from(bytes))
    expect(gz.length).toBeLessThan(450 * 1024)

    const publicFiles = fs.readdirSync(path.join(root, "public", "data"))
    expect(publicFiles.some((f) => f.includes("truth"))).toBe(false)
  })
})
