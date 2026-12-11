/**
 * One-off backfill for scanned S.S. Lazio market releases (no text layer).
 * Renders each PDF with Quick Look and reads it with Tesseract, then parses.
 * Reads only, unless --write is passed (then the parsed scans go into the ledger).
 *
 * Usage:
 *   npm run filings:ocr-lazio
 *   npm run filings:ocr-lazio -- 2021-01-01
 *   npm run filings:ocr-lazio -- --limit 2
 *   npm run filings:ocr-lazio -- --write
 */
import { PrismaClient } from '@prisma/client'
import { extractTextFromPdfBuffer } from '../transfers/filings/pdfExtractor.js'
import { fetchFilingBuffer } from '../transfers/filings/http.js'
import {
  LAZIO_CHANNEL,
  LAZIO_PORTAL_ID,
  LAZIO_TEXT_LAYER_MIN,
  isMarketRelease,
  listLazioReleases,
  oneInfoPdfUrl,
  parseLazioReleaseText,
} from '../transfers/filings/lazio.js'
import { ocrPdfBuffer } from '../transfers/filings/lazioOcr.js'
import { ingestFilingFact } from '../transfers/filings/runner.js'
import type { ExtractedTransferFact, FilingAnnouncement } from '../transfers/filings/types.js'

const eur = (n: number | null | undefined) =>
  n == null ? '-' : n === 0 ? 'Free' : `€${(n / 1_000_000).toFixed(2)}m`
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '-')

function flag(name: string): boolean {
  return process.argv.includes(name)
}

function limit(): number | null {
  const i = process.argv.indexOf('--limit')
  if (i < 0) return null
  const n = parseInt(process.argv[i + 1] ?? '', 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

function sinceDate(): Date {
  const date = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a))
  return new Date(date ?? '2018-01-01')
}

async function main() {
  const since = sinceDate()
  const write = flag('--write')
  const cap = limit()
  console.log(`Lazio scan OCR since ${day(since)}${write ? ' (writing to the ledger)' : ' (read only)'}\n`)

  const rows = (await listLazioReleases(since)).filter((r) => isMarketRelease(r.oggetto))
  const scans: { title: string; pdfUrl: string; publishedAt: Date; pdf: Buffer }[] = []
  let textLayer = 0

  for (const row of rows) {
    const title = (row.oggetto ?? '').trim()
    const pdfUrl = oneInfoPdfUrl(row.pdf)
    const publishedAt = new Date((row.dataDiffusione ?? row.data ?? 0) * 1000)
    let pdf: Buffer
    try {
      pdf = await fetchFilingBuffer(LAZIO_CHANNEL, pdfUrl)
    } catch (err) {
      console.log(`- ${title}: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    if (extractTextFromPdfBuffer(pdf).trim().length >= LAZIO_TEXT_LAYER_MIN) {
      textLayer++
      continue
    }
    scans.push({ title, pdfUrl, publishedAt, pdf })
    if (cap != null && scans.length >= cap) break
  }

  console.log(`Market releases listed:    ${rows.length}`)
  console.log(`Already had a text layer:  ${textLayer}`)
  console.log(`Scans to OCR:              ${scans.length}\n`)

  const facts: ExtractedTransferFact[] = []
  const announcements: FilingAnnouncement[] = []
  const missed: { title: string; error: string }[] = []

  for (let i = 0; i < scans.length; i++) {
    const scan = scans[i]
    console.log(`OCR ${i + 1}/${scans.length}: ${scan.title}`)
    let text = ''
    try {
      text = await ocrPdfBuffer(scan.pdf)
    } catch (err) {
      missed.push({ title: scan.title, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    let parsed: ReturnType<typeof parseLazioReleaseText> = []
    try {
      parsed = parseLazioReleaseText(text, scan.title, scan.publishedAt, scan.pdfUrl)
    } catch (err) {
      missed.push({ title: scan.title, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    if (parsed.length === 0) {
      missed.push({ title: scan.title, error: 'OCR text had no player move' })
      continue
    }
    facts.push(...parsed)
    announcements.push({
      portal: LAZIO_PORTAL_ID,
      sourceUrl: scan.pdfUrl,
      publishedAt: scan.publishedAt,
      title: scan.title,
      rawText: text,
      pdfUrl: scan.pdfUrl,
    })
  }

  console.log(`Transfer facts parsed:     ${facts.length}`)
  console.log(`With a fee:                ${facts.filter((f) => f.feeAmount != null).length}`)
  console.log(`Not parsed:                ${missed.length}\n`)
  console.log('| Date | Player | Counterparty | Direction | Type | Fee |')
  console.log('|---|---|---|---|---|---|')
  for (const f of facts) {
    console.log(
      `| ${day(f.effectiveDate ?? f.publishedAt)} | ${f.playerName} | ${f.counterpartyName ?? '-'} | ${f.direction} | ${f.transferType}${f.isLoan ? ` (${f.loanOptionOrObligation})` : ''} | ${eur(f.feeAmount)} |`
    )
  }
  if (missed.length) {
    console.log('\nNot parsed:')
    for (const x of missed) console.log(`- ${x.title}: ${x.error}`)
  }

  if (!write) return

  const db = new PrismaClient()
  let applied = 0
  let unmatched = 0
  let errors = 0
  try {
    for (const fact of facts) {
      const announcement = announcements.find((a) => a.sourceUrl === fact.sourceUrl)
      if (!announcement) continue
      const result = await ingestFilingFact(db, fact, announcement)
      if (result.status === 'applied') applied++
      else if (result.status === 'error') errors++
      else unmatched++
    }
  } finally {
    await db.$disconnect()
  }
  console.log(`\nLedger: applied=${applied} unmatched=${unmatched} errors=${errors}`)
}

main().catch((err) => {
  console.error('OCR backfill failed:', err)
  process.exit(1)
})
