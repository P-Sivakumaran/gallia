/**
 * Ingest listed-club filings into the transfer ledger (AMF + Juventus IR).
 * Idempotent. Usage:
 *   npm run filings:ingest
 *   npm run filings:ingest -- --skip-juventus
 *   npm run filings:ingest -- --include-sec
 *   npm run filings:ingest -- --amf-since 2025-06-01
 *   npm run filings:ingest -- --lazio-since 2018-01-01   (full Lazio backfill)
 */
import { PrismaClient } from '@prisma/client'
import { runListedClubFilingsIngest } from '../transfers/filings/runner.js'

function flag(name: string): boolean {
  return process.argv.includes(name)
}

function argValue(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const db = new PrismaClient()
  const amfSinceRaw = argValue('--amf-since')
  const lazioSinceRaw = argValue('--lazio-since')
  const summary = await runListedClubFilingsIngest(db, {
    skipAmf: flag('--skip-amf'),
    skipJuventus: flag('--skip-juventus'),
    skipLazio: flag('--skip-lazio'),
    lazioSince: lazioSinceRaw ? new Date(lazioSinceRaw) : undefined,
    amfSince: amfSinceRaw ? new Date(amfSinceRaw) : undefined,
    includeSec: flag('--include-sec') || undefined,
  })

  console.log(
    `[filings:ingest] facts=${summary.facts} applied=${summary.applied} unmatched=${summary.unmatched} errors=${summary.errors}`
  )
  for (const [portal, s] of Object.entries(summary.byPortal)) {
    console.log(`  ${portal}: facts=${s.facts} applied=${s.applied} unmatched=${s.unmatched} errors=${s.errors}`)
  }
  await db.$disconnect()
}

main().catch(async (err) => {
  console.error('[filings:ingest] failed:', err)
  process.exit(1)
})
