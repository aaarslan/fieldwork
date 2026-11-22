import type { ClaimStatus } from "@/domain/schemas"

const CAUSAL_PATTERNS: RegExp[] = [
  /\bcaused\b/gi,
  /\bcauses\b/gi,
  /\bdue to\b/gi,
  /\bbecause of\b/gi,
  /\bdrove\b/gi,
  /\bled to\b/gi,
  /\btriggered\b/gi,
]

export function containsCausalVerb(text: string): boolean {
  return CAUSAL_PATTERNS.some((re) => {
    re.lastIndex = 0
    return re.test(text)
  })
}

export function checkAndQualifyCausalLanguage(params: {
  text: string
  isQuasiExperimental: boolean
  status: ClaimStatus
}): { flagged: boolean; verifiedText: string } {
  const hasCausal = containsCausalVerb(params.text)
  if (!hasCausal) {
    return { flagged: false, verifiedText: params.text }
  }
  if (params.isQuasiExperimental && params.status === "supported") {
    return { flagged: false, verifiedText: params.text }
  }
  return {
    flagged: true,
    verifiedText: `[Qualified — observational association; causal phrasing flagged because quasi-experimental support is absent or not met] ${params.text}`,
  }
}
