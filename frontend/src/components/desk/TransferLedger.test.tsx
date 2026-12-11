import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ClubWindows, moveDate, moveFee, PlayerTransfers } from './TransferLedger'
import type { TransferRow } from '@/types'

const base: TransferRow = {
  id: 1,
  date: '2023-07-19T00:00:00.000Z',
  datePrecision: 'day',
  type: 'permanent',
  feeAmount: 40_000_000,
  feeCurrency: 'EUR',
  feeStatus: 'disclosed',
  source: 'filing',
  confidence: 0.95,
  from: { clubId: 2, name: 'Lazio' },
  to: { clubId: null, name: 'Al Hilal' },
  player: { id: 9, name: 'Sergej Milinković-Savić' },
  citations: [],
}

describe('moveFee', () => {
  it('formats disclosed, reported, loan and free moves', () => {
    expect(moveFee(base)).toBe('€40M')
    expect(moveFee({ ...base, feeStatus: 'reported' })).toBe('€40M reported')
    expect(moveFee({ ...base, type: 'loan', feeAmount: 1_500_000 })).toBe('Loan, €1.5M')
    expect(moveFee({ ...base, type: 'loan', feeAmount: null, feeStatus: 'unknown' })).toBe('Loan')
    expect(moveFee({ ...base, type: 'free', feeAmount: 0, feeStatus: 'free' })).toBe('Free')
    expect(moveFee({ ...base, feeAmount: null, feeStatus: 'unknown' })).toBe('—')
  })
})

describe('moveDate', () => {
  it('respects date precision', () => {
    expect(moveDate({ date: base.date, datePrecision: 'year' })).toBe('2023')
    expect(moveDate({ date: base.date, datePrecision: 'month' })).toBe('Jul 2023')
    expect(moveDate({ date: base.date, datePrecision: 'day' })).toBe('19 Jul 2023')
    expect(moveDate({ date: null, datePrecision: 'day' })).toBe('Undated')
  })
})

describe('PlayerTransfers', () => {
  it('shows the DILA credit and the file link for AMF facts', () => {
    render(
      <PlayerTransfers
        rows={[
          {
            ...base,
            citations: [
              {
                source: 'filing',
                sourceUrl: 'https://www.info-financiere.gouv.fr/x.pdf',
                licence: 'etalab-2.0',
                retrievedAt: '2026-11-30T00:00:00.000Z',
                credit: 'DILA (info-financiere.gouv.fr), Licence Ouverte 2.0',
              },
            ],
          },
        ]}
      />
    )
    expect(screen.getByRole('link', { name: 'Club filing' })).toHaveAttribute('href', 'https://www.info-financiere.gouv.fr/x.pdf')
    expect(screen.getByText(/DILA \(info-financiere\.gouv\.fr\), Licence Ouverte 2\.0, retrieved 30 Nov 2026/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Lazio' })).toHaveAttribute('href', '/club/2')
  })

  it('has an empty state', () => {
    render(<PlayerTransfers rows={[]} />)
    expect(screen.getByText('No recorded moves for this player yet.')).toBeInTheDocument()
  })
})

describe('ClubWindows', () => {
  it('summarises each window', () => {
    render(
      <ClubWindows
        windows={[{ key: '2023-summer', label: 'Summer 2023', arrivals: [], departures: [base], spent: null, received: 40_000_000, unknownFees: 0 }]}
      />
    )
    expect(screen.getByText('Summer 2023')).toBeInTheDocument()
    expect(screen.getByText('0 in · 1 out · received €40M')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Summer 2023 departures' })).toBeInTheDocument()
  })
})
