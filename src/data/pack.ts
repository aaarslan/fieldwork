import {
  CHANNEL_VALUES,
  FUNNEL_STAGE_VALUES,
  IDP_VALUES,
  PLAN_VALUES,
  REGION_VALUES,
  type AccountRecord,
  type CompactPack,
  type EventRecord,
  type FunnelStage,
} from "@/domain/schemas"
import { hashBucket100, parseUtcMs, sha256Hex } from "./prng"

export interface MaterializedAccount extends AccountRecord {
  idx: number
  signupMs: number
  firstSignupEventMs: number
  rawSignupEventCount: number
  stageFirstMs: Partial<Record<FunnelStage, number>>
  flagExposed: boolean | null
}

export interface MaterializedPack {
  raw: CompactPack
  accounts: MaterializedAccount[]
  events: EventRecord[]
  accountById: Map<string, MaterializedAccount>
  ticketsByAccountId: Map<string, CompactPack["supportTickets"]>
}

export function computePackSha256(pack: Omit<CompactPack, "packSha256">): string {
  return sha256Hex(JSON.stringify(pack))
}

export function verifyPackIntegrity(pack: CompactPack): boolean {
  const { packSha256, ...rest } = pack
  return computePackSha256(rest) === packSha256
}

export function resolveFlagExposedFromChanges(
  account: Pick<AccountRecord, "account_id" | "sso_required" | "signup_at">,
  flagChanges: CompactPack["flagChanges"]
): boolean {
  if (!account.sso_required) return false
  const redirectChanges = flagChanges
    .filter((f) => f.flag === "auth.sso_redirect_v2")
    .sort((a, b) => a.ts.localeCompare(b.ts))

  let activeRollout = 0
  for (const change of redirectChanges) {
    if (account.signup_at >= change.ts) {
      activeRollout = change.rollout_pct
    }
  }
  if (activeRollout <= 0) return false
  if (activeRollout >= 100) return true
  return hashBucket100(account.account_id) < activeRollout
}

export function materializePack(
  pack: CompactPack,
  options?: { flagsAvailable?: boolean }
): MaterializedPack {
  const flagsAvailable = options?.flagsAvailable ?? true
  const nAccounts = pack.accounts.account_id.length
  const accounts: MaterializedAccount[] = new Array(nAccounts)
  const accountById = new Map<string, MaterializedAccount>()

  for (let i = 0; i < nAccounts; i++) {
    const account_id = pack.accounts.account_id[i]!
    const sso_required = pack.accounts.sso_required[i] === 1
    const signup_at = pack.accounts.signup_at[i]!
    const base: AccountRecord = {
      account_id,
      company_name: pack.accounts.company_name[i]!,
      plan: PLAN_VALUES[pack.accounts.plan[i]!]!,
      channel: CHANNEL_VALUES[pack.accounts.channel[i]!]!,
      region: REGION_VALUES[pack.accounts.region[i]!]!,
      idp: IDP_VALUES[pack.accounts.idp[i]!]!,
      sso_required,
      is_internal: pack.accounts.is_internal[i] === 1,
      signup_at,
      client_version: pack.accounts.client_version[i]!,
    }
    const signupMs = parseUtcMs(signup_at)
    const mat: MaterializedAccount = {
      ...base,
      idx: i,
      signupMs,
      firstSignupEventMs: signupMs,
      rawSignupEventCount: 0,
      stageFirstMs: {},
      flagExposed: flagsAvailable
        ? resolveFlagExposedFromChanges(base, pack.flagChanges)
        : null,
    }
    accounts[i] = mat
    accountById.set(account_id, mat)
  }

  const nEvents = pack.events.event_id.length
  const events: EventRecord[] = new Array(nEvents)
  for (let i = 0; i < nEvents; i++) {
    const accIdx = pack.events.account_idx[i]!
    const account = accounts[accIdx]!
    const name = FUNNEL_STAGE_VALUES[pack.events.name[i]!]!
    const ts = pack.events.ts[i]!
    const tsMs = parseUtcMs(ts)
    events[i] = {
      event_id: pack.events.event_id[i]!,
      account_id: account.account_id,
      name,
      ts,
      client_version: pack.events.client_version[i]!,
    }
    if (name === "signup_completed") {
      account.rawSignupEventCount += 1
      if (account.rawSignupEventCount === 1 || tsMs < account.firstSignupEventMs) {
        account.firstSignupEventMs = tsMs
      }
    }
    const prev = account.stageFirstMs[name]
    if (prev === undefined || tsMs < prev) {
      account.stageFirstMs[name] = tsMs
    }
  }

  const ticketsByAccountId = new Map<string, CompactPack["supportTickets"]>()
  for (const ticket of pack.supportTickets) {
    if (!ticket.account_id) continue
    const list = ticketsByAccountId.get(ticket.account_id)
    if (list) list.push(ticket)
    else ticketsByAccountId.set(ticket.account_id, [ticket])
  }

  return {
    raw: pack,
    accounts,
    events,
    accountById,
    ticketsByAccountId,
  }
}
