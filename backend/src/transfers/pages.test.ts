import { describe, expect, it } from 'vitest'
import { creditFor, groupByWindow, windowOf, type TransferRow } from './pages.js'

type RowInput = Partial<Omit<TransferRow, 'from' | 'to'>> & { date: string; from: number | null; to: number | null }

function row(p: RowInput): TransferRow {
  return {
    id: Math.floor(Math.random() * 1e6),
    datePrecision: 'day',
    type: 'permanent',
    feeAmount: null,
    feeCurrency: null,
    feeStatus: 'unknown',
    source: 'wikidata',
    confidence: 0.8,
    player: { id: 1, name: 'P' },
    citations: [],
    ...p,
    date: p.date,
    from: { clubId: p.from, name: null },
    to: { clubId: p.to, name: null },
  }
}

describe('windowOf', () => {
  it('names summer and winter windows', () => {
    expect(windowOf(new Date('2025-07-15')).key).toBe('2025-summer')
    expect(windowOf(new Date('2025-09-01')).key).toBe('2025-summer')
    expect(windowOf(new Date('2026-01-31')).key).toBe('2026-winter')
    expect(windowOf(new Date('2025-12-20')).key).toBe('2026-winter')
    expect(windowOf(new Date('2026-04-02')).key).toBe('2026-other')
  })
})

describe('groupByWindow', () => {
  const CLUB = 7
  const rows = [
    row({ date: '2025-07-10', from: 3, to: CLUB, feeAmount: 11_000_000, feeStatus: 'disclosed' }),
    row({ date: '2025-08-20', from: CLUB, to: 4, feeAmount: 40_000_000, feeStatus: 'disclosed' }),
    row({ date: '2025-08-21', from: CLUB, to: 5, type: 'loan' }),
    row({ date: '2025-08-22', from: 6, to: CLUB }),
    row({ date: '2026-01-15', from: 6, to: CLUB, feeAmount: 2_000_000, feeStatus: 'reported' }),
  ]

  it('splits arrivals and departures and sums known fees per window, newest first', () => {
    const w = groupByWindow(CLUB, rows)
    expect(w.map((b) => b.key)).toEqual(['2026-winter', '2025-summer'])
    const summer = w[1]
    expect(summer.arrivals).toHaveLength(2)
    expect(summer.departures).toHaveLength(2)
    expect(summer.spent).toBe(11_000_000)
    expect(summer.received).toBe(40_000_000)
    // The loan is not counted as an unknown fee; the unpriced permanent arrival is.
    expect(summer.unknownFees).toBe(1)
    expect(w[0].spent).toBe(2_000_000)
    expect(w[0].received).toBeNull()
  })

  it('skips undated moves', () => {
    expect(groupByWindow(CLUB, [{ ...rows[0], date: null }])).toEqual([])
  })
})

describe('creditFor', () => {
  it('credits DILA for French AMF facts', () => {
    expect(creditFor('etalab-2.0')).toMatch(/DILA/)
    expect(creditFor('none')).toBeNull()
  })
})
