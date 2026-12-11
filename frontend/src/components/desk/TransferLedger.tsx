import Link from 'next/link'
import type { ContractRow, TransferCitation, TransferRow, ClubTransferWindow } from '@/types'
import { CURRENCY_SYMBOLS, formatMillions, toMillions } from '@/lib/format'

/**
 * Transfer ledger panels: a player's moves and contract history, and a club's windows.
 * Every move shows where it came from; licences that require credit (DILA for French AMF
 * filings) get it next to the fact. Provider market values never appear here.
 */

const SOURCE_LABEL: Record<string, string> = {
  filing: 'Club filing',
  news: 'News report',
  wikidata: 'Wikidata',
  thestatsapi: 'Squad sync',
  manual: 'Admin',
}

const MONTH = { month: 'short', year: 'numeric', timeZone: 'UTC' } as const
const DAY = { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } as const

export function moveDate(row: Pick<TransferRow, 'date' | 'datePrecision'>): string {
  if (!row.date) return 'Undated'
  const d = new Date(row.date)
  if (row.datePrecision === 'year') return String(d.getUTCFullYear())
  if (row.datePrecision === 'month') return d.toLocaleDateString('en-GB', MONTH)
  const day = d.toLocaleDateString('en-GB', DAY)
  return row.datePrecision === 'detected' ? `Seen ${day}` : day
}

export function money(amount: number, currency: string | null): string {
  const symbol = CURRENCY_SYMBOLS[currency ?? 'EUR'] ?? `${currency} `
  return `${symbol}${formatMillions(toMillions(amount))}`
}

export function moveFee(row: Pick<TransferRow, 'type' | 'feeAmount' | 'feeCurrency' | 'feeStatus'>): string {
  if (row.feeStatus === 'free' || row.type === 'free') return row.type === 'loan' ? 'Free loan' : 'Free'
  if (row.feeAmount != null && row.feeAmount > 0) {
    const fee = money(row.feeAmount, row.feeCurrency)
    const prefix = row.type === 'loan' ? 'Loan, ' : ''
    return row.feeStatus === 'reported' ? `${prefix}${fee} reported` : `${prefix}${fee}`
  }
  if (row.type === 'loan') return 'Loan'
  if (row.type === 'loan_end') return 'Loan return'
  if (row.feeStatus === 'undisclosed') return 'Undisclosed'
  return '—'
}

function ClubCell({ club }: { club: TransferRow['from'] }) {
  if (club.clubId != null && club.name) {
    return <Link href={`/club/${club.clubId}`} className="g-green-link">{club.name}</Link>
  }
  return <>{club.name ?? <span className="g-muted">Unknown</span>}</>
}

function Sources({ row }: { row: TransferRow }) {
  if (row.citations.length === 0) {
    return <span className="g-note">{SOURCE_LABEL[row.source] ?? row.source}</span>
  }
  return (
    <span className="g-ledger-sources">
      {row.citations.map((c: TransferCitation, i) => {
        const label = SOURCE_LABEL[c.source.split(':')[0]] ?? c.source
        const retrieved = new Date(c.retrievedAt).toLocaleDateString('en-GB', DAY)
        return (
          <span key={`${c.source}-${i}`} className="g-note">
            {c.sourceUrl ? (
              <a href={c.sourceUrl} className="g-green-link" rel="noopener noreferrer" target="_blank">{label}</a>
            ) : (
              label
            )}
            {c.credit && <span className="g-ledger-credit">{c.credit}, retrieved {retrieved}</span>}
          </span>
        )
      })}
    </span>
  )
}

export function PlayerTransfers({ rows }: { rows: TransferRow[] }) {
  return (
    <section className="g-panel" aria-labelledby="player-transfers-heading">
      <div className="g-panel-heading">
        <h2 id="player-transfers-heading">Transfer history</h2>
        <span className="g-count-label">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <div className="g-table-empty"><p className="g-muted">No recorded moves for this player yet.</p></div>
      ) : (
        <div className="g-table-scroll" tabIndex={0} role="region" aria-label="Transfer history">
          <table className="g-table g-ledger-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">From</th>
                <th scope="col">To</th>
                <th scope="col" className="num">Fee</th>
                <th scope="col">Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="g-nowrap">{moveDate(r)}</td>
                  <td><ClubCell club={r.from} /></td>
                  <td><ClubCell club={r.to} /></td>
                  <td className="num g-nowrap">{moveFee(r)}</td>
                  <td><Sources row={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function PlayerContracts({ rows }: { rows: ContractRow[] }) {
  if (rows.length === 0) return null
  return (
    <section className="g-panel" aria-labelledby="player-contracts-heading">
      <div className="g-panel-heading"><h2 id="player-contracts-heading">Contract history</h2></div>
      <div className="g-table-scroll" tabIndex={0} role="region" aria-label="Contract history">
        <table className="g-table g-ledger-table">
          <thead>
            <tr>
              <th scope="col">Club</th>
              <th scope="col">Runs until</th>
              <th scope="col">Signed</th>
              <th scope="col">Status</th>
              <th scope="col">Source</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td>{c.clubId != null && c.clubName ? <Link href={`/club/${c.clubId}`} className="g-green-link">{c.clubName}</Link> : (c.clubName ?? '—')}</td>
                <td>{new Date(c.expiresOn).toLocaleDateString('en-GB', MONTH)}</td>
                <td>{c.signedOn ? new Date(c.signedOn).toLocaleDateString('en-GB', DAY) : '—'}</td>
                <td>{c.current ? 'Current' : 'Replaced by an extension'}</td>
                <td className="g-note">{SOURCE_LABEL[c.source.split(':')[0]] ?? c.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function windowSummary(w: ClubTransferWindow): string {
  const parts = [`${w.arrivals.length} in`, `${w.departures.length} out`]
  if (w.spent != null) parts.push(`spent ${money(w.spent, 'EUR')}`)
  if (w.received != null) parts.push(`received ${money(w.received, 'EUR')}`)
  if (w.unknownFees > 0) parts.push(`${w.unknownFees} fee${w.unknownFees === 1 ? '' : 's'} not known`)
  return parts.join(' · ')
}

function WindowTable({ label, rows, counterparty }: { label: string; rows: TransferRow[]; counterparty: 'from' | 'to' }) {
  return (
    <div className="g-table-scroll" tabIndex={0} role="region" aria-label={label}>
      <table className="g-table g-ledger-table">
        <caption className="g-ledger-caption">{label}</caption>
        <thead>
          <tr>
            <th scope="col">Player</th>
            <th scope="col">{counterparty === 'from' ? 'From' : 'To'}</th>
            <th scope="col">Date</th>
            <th scope="col" className="num">Fee</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td><Link href={`/player/${r.player.id}`} className="g-green-link">{r.player.name}</Link></td>
              <td><ClubCell club={r[counterparty]} /></td>
              <td className="g-nowrap">{moveDate(r)}</td>
              <td className="num g-nowrap">{moveFee(r)}</td>
              <td><Sources row={r} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ClubWindows({ windows, limit = 8 }: { windows: ClubTransferWindow[]; limit?: number }) {
  const shown = windows.slice(0, limit)
  return (
    <section className="g-panel" aria-labelledby="club-windows-heading">
      <div className="g-panel-heading">
        <h2 id="club-windows-heading">Transfer windows</h2>
        <span className="g-count-label">Recorded moves</span>
      </div>
      {shown.length === 0 ? (
        <div className="g-table-empty"><p className="g-muted">No recorded moves for this club yet.</p></div>
      ) : (
        shown.map((w, i) => (
          <details key={w.key} className="g-ledger-window" open={i < 2}>
            <summary>
              <strong>{w.label}</strong>
              <span className="g-note">{windowSummary(w)}</span>
            </summary>
            {w.arrivals.length > 0 && <WindowTable label={`${w.label} arrivals`} rows={w.arrivals} counterparty="from" />}
            {w.departures.length > 0 && <WindowTable label={`${w.label} departures`} rows={w.departures} counterparty="to" />}
          </details>
        ))
      )}
    </section>
  )
}
