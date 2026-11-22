export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

/**
 * Wilson score confidence interval (95% default) for a binomial proportion.
 */
export function wilsonInterval(
  numerator: number,
  denominator: number,
  z = 1.959963984540054
): [number, number] {
  if (denominator <= 0) return [0, 1]
  const p = Math.max(0, Math.min(1, numerator / denominator))
  const z2 = z * z
  const denom = 1 + z2 / denominator
  const center = (p + z2 / (2 * denominator)) / denom
  const half =
    (z * Math.sqrt((p * (1 - p) + z2 / (4 * denominator)) / denominator)) /
    denom
  return [
    round4(Math.max(0, center - half)),
    round4(Math.min(1, center + half)),
  ]
}

/**
 * Newcombe (Method 10) 95% interval for difference of proportions (B - A) in percentage points.
 */
export function newcombeDiffIntervalPp(
  numA: number,
  denA: number,
  numB: number,
  denB: number
): [number, number] {
  if (denA <= 0 || denB <= 0) return [-100, 100]
  const p1 = numA / denA
  const p2 = numB / denB
  const [l1, u1] = wilsonInterval(numA, denA)
  const [l2, u2] = wilsonInterval(numB, denB)
  const diff = p2 - p1
  const lo = diff - Math.sqrt((p2 - l2) ** 2 + (u1 - p1) ** 2)
  const hi = diff + Math.sqrt((u2 - p2) ** 2 + (p1 - l1) ** 2)
  return [
    round2(Math.max(-100, lo * 100)),
    round2(Math.min(100, hi * 100)),
  ]
}

export function intervalsOverlap(
  a: [number, number],
  b: [number, number]
): boolean {
  return Math.max(a[0], b[0]) <= Math.min(a[1], b[1])
}
