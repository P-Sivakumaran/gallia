/**
 * Dry run: list and parse S.S. Lazio market releases from 1Info.
 * Reads only; writes nothing to the DB.
 * Usage: npm run filings:dry-run-lazio -- [since YYYY-MM-DD, default 2018-01-01]
 */
import { fetchLazioFacts } from '../transfers/filings/lazio.js'

const eur = (n: number | null | undefined) =>
  n == null ? '-' : n === 0 ? 'Free' : `€${(n / 1_000_000).toFixed(2)}m`
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '-')

async function main() {
  const since = new Date(process.argv[2] ?? '2018-01-01')
  console.log(`Lazio 1Info dry run: releases since ${day(since)} (≥2 s between requests)\n`)

  const { announcements, facts, failures } = await fetchLazioFacts(since)
  const ocr = failures.filter((f) => f.error.includes('OCR'))

  console.log(`Market releases fetched:  ${announcements.length}`)
  console.log(`Scanned (need OCR):       ${ocr.length}`)
  console.log(`Transfer facts parsed:    ${facts.length}`)
  console.log(`With fee:                 ${facts.filter((f) => f.feeAmount != null).length}\n`)

  console.log('| Date | Player | Counterparty | Direction | Type | Fee | Instalments | Add-ons | Sell-on | Contract end |')
  console.log('|---|---|---|---|---|---|---|---|---|---|')
  for (const f of facts) {
    console.log(
      `| ${day(f.effectiveDate ?? f.publishedAt)} | ${f.playerName} | ${f.counterpartyName ?? '-'} | ${f.direction} | ${f.transferType}${f.isLoan ? ` (${f.loanOptionOrObligation})` : ''} | ${eur(f.feeAmount)} | ${f.instalmentYears ?? '-'} | ${eur(f.addOnsAmount)} | ${f.sellOnPercent != null ? `${f.sellOnPercent}%` : '-'} | ${day(f.contractExpiresOn)} |`
    )
  }
  if (ocr.length) console.log(`\n${ocr.length} scans are left for: npm run filings:ocr-lazio`)
  if (failures.length) {
    console.log('\nNot parsed:')
    for (const x of failures) console.log(`- ${x.title}: ${x.error}`)
  }
}

main().catch((err) => {
  console.error('Dry run failed:', err)
  process.exit(1)
})
