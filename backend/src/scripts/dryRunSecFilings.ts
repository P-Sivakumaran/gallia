/**
 * Dry run: read a listed club's 6-K and 20-F filings on SEC EDGAR and print what the parser finds,
 * with the sentence behind each match. Writes nothing to the DB. Needs SEC_CONTACT_EMAIL or the
 * Keychain item gallia-sec-contact. Usage: npm run filings:dry-run-sec -- [since YYYY-MM-DD]
 */
import { fetchSecFacts } from '../transfers/filings/secEdgar.js'

async function main() {
  const since = new Date(process.argv[2] ?? '2025-06-01')
  const { announcements, facts, failures, skipped } = await fetchSecFacts('manchester_united', since)
  if (skipped) {
    console.log(skipped)
    return
  }
  console.log(`Documents read: ${announcements.length}`)
  console.log(`Candidate transfers: ${facts.length}\n`)
  for (const f of facts) {
    console.log(`${f.publishedAt.toISOString().slice(0, 10)} ${f.direction} ${f.playerName} / ${f.counterpartyName}${f.isLoan ? ' (loan)' : ''}`)
    console.log(`  ${f.details.sentence as string}\n  ${f.sourceUrl}`)
  }
  if (failures.length) {
    console.log('\nNot read:')
    for (const x of failures) console.log(`- ${x.title}: ${x.error}`)
  }
}

main().catch((err) => {
  console.error('Dry run failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
