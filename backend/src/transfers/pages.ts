import type { PrismaClient } from '@prisma/client'

/**
 * Read models for the public transfer pages: a player's transfer timeline and contract history,
 * and a club's window ledger. Provider market values are never included (Siva, 2026-11-26).
 */

export interface TransferCitation {
  source: string
  sourceUrl: string | null
  licence: string
  retrievedAt: string
  /** Credit line the licence requires, e.g. DILA for French AMF filings (etalab-2.0). */
  credit: string | null
}

export interface TransferRow {
  id: number
  date: string | null
  datePrecision: string
  type: string
  feeAmount: number | null
  feeCurrency: string | null
  feeStatus: string
  source: string
  confidence: number
  from: { clubId: number | null; name: string | null }
  to: { clubId: number | null; name: string | null }
  player: { id: number; name: string }
  citations: TransferCitation[]
}

export interface ContractRow {
  id: number
  clubId: number | null
  clubName: string | null
  expiresOn: string
  signedOn: string | null
  source: string
  observedAt: string
  current: boolean
}

export interface WindowBucket {
  /** e.g. "2025-summer", "2026-winter", "2025-other" */
  key: string
  label: string
  arrivals: TransferRow[]
  departures: TransferRow[]
  /** Sum of disclosed/reported fees in euros; null when no fee in that direction is known. */
  spent: number | null
  received: number | null
  /** Moves in this window with no known fee (loans and free moves excluded). */
  unknownFees: number
}

/** Licence -> the credit a public page must show next to the fact; null when none is required (CC0, own facts). */
export function creditFor(licence: string): string | null {
  if (licence === 'etalab-2.0') return 'DILA (info-financiere.gouv.fr), Licence Ouverte 2.0'
  if (licence.startsWith('CC-BY')) return licence
  return null
}

/**
 * Transfer window a date falls in. Summer: June to September. Winter: December to February,
 * named by its January. Anything else is "other" (free-agent signings, early deals).
 */
export function windowOf(date: Date): { key: string; label: string; order: number } {
  const y = date.getUTCFullYear()
  const m = date.getUTCMonth() // 0 = Jan
  if (m >= 5 && m <= 8) return { key: `${y}-summer`, label: `Summer ${y}`, order: y * 10 + 6 }
  if (m === 11) return { key: `${y + 1}-winter`, label: `Winter ${y + 1}`, order: (y + 1) * 10 + 1 }
  if (m <= 1) return { key: `${y}-winter`, label: `Winter ${y}`, order: y * 10 + 1 }
  return { key: `${y}-other`, label: `${y}, outside a window`, order: y * 10 + (m < 5 ? 3 : 9) }
}

const PAID = new Set(['disclosed', 'reported'])
const NO_FEE_EXPECTED = new Set(['loan', 'loan_end', 'free'])

/** Group a club's moves by window, newest first, with spent and received totals. */
export function groupByWindow(clubId: number, rows: TransferRow[]): WindowBucket[] {
  const buckets = new Map<string, WindowBucket & { order: number }>()
  for (const row of rows) {
    if (!row.date) continue
    const w = windowOf(new Date(row.date))
    let b = buckets.get(w.key)
    if (!b) {
      b = { key: w.key, label: w.label, order: w.order, arrivals: [], departures: [], spent: null, received: null, unknownFees: 0 }
      buckets.set(w.key, b)
    }
    const arriving = row.to.clubId === clubId
    ;(arriving ? b.arrivals : b.departures).push(row)
    if (row.feeAmount != null && PAID.has(row.feeStatus)) {
      if (arriving) b.spent = (b.spent ?? 0) + row.feeAmount
      else b.received = (b.received ?? 0) + row.feeAmount
    } else if (!NO_FEE_EXPECTED.has(row.type) && row.feeStatus !== 'free') {
      b.unknownFees++
    }
  }
  return [...buckets.values()]
    .sort((a, b) => b.order - a.order)
    .map(({ order: _order, ...b }) => b)
}

type TransferRecord = Awaited<ReturnType<PrismaClient['transfer']['findMany']>>[number] & {
  player?: { id: number; name: string }
}

async function toRows(db: PrismaClient, transfers: TransferRecord[]): Promise<TransferRow[]> {
  const clubIds = [...new Set(transfers.flatMap((t) => [t.fromClubId, t.toClubId]).filter((x): x is number => x != null))]
  const clubs = clubIds.length ? await db.club.findMany({ where: { id: { in: clubIds } }, select: { id: true, name: true } }) : []
  const clubName = new Map(clubs.map((c) => [c.id, c.name]))

  const ids = transfers.map((t) => t.id)
  const facts = ids.length
    ? await db.sourcedFact.findMany({
        where: { entityType: 'TRANSFER', entityId: { in: ids }, field: 'move', supersededAt: null },
        orderBy: { retrievedAt: 'asc' },
      })
    : []
  const citations = new Map<number, TransferCitation[]>()
  for (const f of facts) {
    const list = citations.get(f.entityId) ?? []
    if (!list.some((c) => c.source === f.source && c.sourceUrl === f.sourceUrl)) {
      list.push({
        source: f.source,
        sourceUrl: f.sourceUrl,
        licence: f.licence,
        retrievedAt: f.retrievedAt.toISOString(),
        credit: creditFor(f.licence),
      })
    }
    citations.set(f.entityId, list)
  }

  return transfers.map((t) => ({
    id: t.id,
    date: t.date ? t.date.toISOString() : null,
    datePrecision: t.datePrecision,
    type: t.type,
    feeAmount: t.feeAmount,
    feeCurrency: t.feeCurrency,
    feeStatus: t.feeStatus,
    source: t.source,
    confidence: t.confidence,
    from: { clubId: t.fromClubId, name: (t.fromClubId != null ? clubName.get(t.fromClubId) : null) ?? t.fromTeamName },
    to: { clubId: t.toClubId, name: (t.toClubId != null ? clubName.get(t.toClubId) : null) ?? t.toTeamName },
    player: t.player ?? { id: t.playerId, name: '' },
    citations: citations.get(t.id) ?? [],
  }))
}

export async function playerTransfers(db: PrismaClient, playerId: number): Promise<TransferRow[]> {
  const transfers = await db.transfer.findMany({
    where: { playerId },
    orderBy: [{ date: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    include: { player: { select: { id: true, name: true } } },
  })
  return toRows(db, transfers)
}

export async function playerContracts(db: PrismaClient, playerId: number): Promise<ContractRow[]> {
  const contracts = await db.contractFact.findMany({ where: { playerId }, orderBy: { observedAt: 'desc' } })
  const clubIds = [...new Set(contracts.map((c) => c.clubId).filter((x): x is number => x != null))]
  const clubs = clubIds.length ? await db.club.findMany({ where: { id: { in: clubIds } }, select: { id: true, name: true } }) : []
  const clubName = new Map(clubs.map((c) => [c.id, c.name]))
  return contracts.map((c) => ({
    id: c.id,
    clubId: c.clubId,
    clubName: c.clubId != null ? (clubName.get(c.clubId) ?? null) : null,
    expiresOn: c.expiresOn.toISOString(),
    signedOn: c.signedOn ? c.signedOn.toISOString() : null,
    source: c.source,
    observedAt: c.observedAt.toISOString(),
    current: c.supersededAt == null,
  }))
}

export async function clubWindows(db: PrismaClient, clubId: number, since?: Date): Promise<WindowBucket[]> {
  const transfers = await db.transfer.findMany({
    where: {
      OR: [{ toClubId: clubId }, { fromClubId: clubId }],
      date: since ? { gte: since } : { not: null },
    },
    orderBy: { date: 'desc' },
    include: { player: { select: { id: true, name: true } } },
    take: 2000,
  })
  return groupByWindow(clubId, await toRows(db, transfers))
}
