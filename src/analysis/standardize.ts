import type { MaterializedAccount } from "@/data/pack"
import type { MixAdjustmentSummary } from "@/domain/schemas"
import { round2, round4 } from "./stats"

export function computeMixAdjustedComparison(
  preAccounts: MaterializedAccount[],
  postAccounts: MaterializedAccount[],
  completedFn: (acc: MaterializedAccount) => boolean,
  options?: {
    preDenomFn?: (acc: MaterializedAccount) => number
    postDenomFn?: (acc: MaterializedAccount) => number
  }
): MixAdjustmentSummary {
  const stratumKey = (a: MaterializedAccount) => `${a.plan}::${a.channel}`
  const preWeight = options?.preDenomFn ?? (() => 1)
  const postWeight = options?.postDenomFn ?? (() => 1)

  const preTotals = new Map<string, { num: number; den: number }>()
  let preNum = 0
  let preDen = 0
  for (const acc of preAccounts) {
    const k = stratumKey(acc)
    const w = preWeight(acc)
    const entry = preTotals.get(k) ?? { num: 0, den: 0 }
    entry.den += w
    preDen += w
    if (completedFn(acc)) {
      entry.num += 1
      preNum += 1
    }
    preTotals.set(k, entry)
  }

  const postTotals = new Map<string, { num: number; den: number }>()
  let postNum = 0
  let postDen = 0
  for (const acc of postAccounts) {
    const k = stratumKey(acc)
    const w = postWeight(acc)
    const entry = postTotals.get(k) ?? { num: 0, den: 0 }
    entry.den += w
    postDen += w
    if (completedFn(acc)) {
      entry.num += 1
      postNum += 1
    }
    postTotals.set(k, entry)
  }

  const rawPreRate = preDen > 0 ? preNum / preDen : 0
  const rawPostRate = postDen > 0 ? postNum / postDen : 0

  let weightSum = 0
  let weightedPost = 0
  for (const [k, preStratum] of preTotals) {
    const postStratum = postTotals.get(k)
    if (!postStratum || postStratum.den === 0) continue
    const w = preStratum.den
    const postStratumRate = postStratum.num / postStratum.den
    weightedPost += w * postStratumRate
    weightSum += w
  }

  const adjustedPostRate = weightSum > 0 ? weightedPost / weightSum : rawPostRate
  const rawDiffPp = round2((rawPostRate - rawPreRate) * 100)
  const adjustedDiffPp = round2((adjustedPostRate - rawPreRate) * 100)
  const mixExplainedPp = round2((rawPostRate - adjustedPostRate) * 100)
  const residualPp = adjustedDiffPp

  return {
    rawPreRate: round4(rawPreRate),
    rawPostRate: round4(rawPostRate),
    adjustedPostRate: round4(adjustedPostRate),
    rawDiffPp,
    adjustedDiffPp,
    mixExplainedPp,
    residualPp,
  }
}
