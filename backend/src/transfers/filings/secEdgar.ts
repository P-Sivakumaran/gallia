/**
 * Manchester United plc on SEC EDGAR: 6-K and 20-F filings.
 *
 * SEC fair access requires a contact address in the User-Agent. It is read at run time from
 * SEC_CONTACT_EMAIL or the Keychain (service gallia-sec-contact), sent only to SEC hosts, and
 * never stored or logged. With neither set, EDGAR is skipped.
 *
 * Whether these filings name individual transfers has not been checked against real documents:
 * the patterns below are written against synthetic excerpts. The parser never reports a fee; it
 * keeps the matched sentence so a person can read it.
 */
import { execFileSync } from 'node:child_process'
import { htmlToText } from './dkOam.js'
import { fetchFilingJson, fetchFilingText, FILINGS_USER_AGENT } from './http.js'
import type { ExtractedTransferFact, FilingAnnouncement, TransferDirection } from './types.js'

export const SEC_CHANNEL = 'sec-edgar'
export const SEC_ISSUERS: Record<string, { cik: number }> = {
  manchester_united: { cik: 1549107 },
}
export const SEC_FORMS = ['6-K', '20-F']
export const SEC_NO_CONTACT =
  'SEC EDGAR skipped: set SEC_CONTACT_EMAIL or the Keychain item gallia-sec-contact (SEC requires a contact address).'

function readKeychainContact(): string {
  return execFileSync('security', ['find-generic-password', '-a', process.env.USER ?? '', '-s', 'gallia-sec-contact', '-w'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

export function secContact(env: NodeJS.ProcessEnv = process.env, readKeychain: () => string = readKeychainContact): string | null {
  const fromEnv = env.SEC_CONTACT_EMAIL?.trim()
  if (fromEnv) return fromEnv
  try {
    return readKeychain().trim() || null
  } catch {
    return null
  }
}

export interface SecFiling {
  form: string
  accession: string
  filedAt: Date
  primaryDocument: string
}

export interface SecSubmissions {
  filings: { recent: { accessionNumber: string[]; filingDate: string[]; form: string[]; primaryDocument: string[] } }
}

/** 6-K and 20-F filings (amendments excluded) filed on or after `since`, from the "recent" block. */
export function listSecFilings(submissions: SecSubmissions, since: Date): SecFiling[] {
  const r = submissions.filings.recent
  return r.accessionNumber
    .map((accession, i) => ({
      form: r.form[i],
      accession,
      filedAt: new Date(`${r.filingDate[i]}T00:00:00Z`),
      primaryDocument: r.primaryDocument[i],
    }))
    .filter((f) => SEC_FORMS.includes(f.form) && f.filedAt >= since)
}

/** The primary document plus any exhibit 99 HTML files, where 6-K press releases usually sit. */
export function documentsToRead(filing: SecFiling, fileNames: string[]): string[] {
  const exhibits = fileNames.filter((n) => /ex(?:hibit)?[-_]?99.*\.html?$/i.test(n))
  return [...new Set([filing.primaryDocument, ...exhibits].filter(Boolean))]
}

// Runs of capitalised words; clubs may carry particles ("de", "of").
const WORD = String.raw`\p{Lu}(?:[\p{L}'’&-]|\.(?=\p{L}))*`
const NAME = String.raw`${WORD}(?:\s+(?:(?:de|da|di|van|von|der)\s+)?${WORD}){0,3}`
const CLUB = String.raw`${WORD}(?:\s+(?:(?:de|do|da|di|del|of)\s+)?${WORD}){0,4}`

const NOT_A_NAME = /^(?:The|A|An|We|Our|Its|Their|January|February|March|April|May|June|July|August|September|October|November|December|Premier|League|Champions|Europa|Company|Group|Club|Revenue|Players?|Registrations?|First|Second|Third|Fourth|Fiscal|Old|Trafford|Manchester)\b/u

const ACQUISITION_CUE = /\b(?:sign(?:ed|ing|ings)|acquir(?:ed|ing)|acquisitions? of)\b/i
const DISPOSAL_CUE = /\b(?:s[ao]ld|sales? of|disposals? of|disposed of)\b/i

function sentences(text: string): string[] {
  return text.replace(/\s+/g, ' ').split(/(?<=[a-z0-9)%]\.)\s+(?=\p{Lu})/u)
}

export function parseSecTransfers(
  text: string,
  doc: { sourceUrl: string; publishedAt: Date; title: string; form: string },
  portalId = 'manchester_united',
): ExtractedTransferFact[] {
  const facts = new Map<string, ExtractedTransferFact>()
  for (const sentence of sentences(text)) {
    const acquisition = ACQUISITION_CUE.test(sentence)
    const disposal = DISPOSAL_CUE.test(sentence)
    // A sentence with both cues can't be assigned a direction safely.
    if (acquisition === disposal) continue
    const direction: TransferDirection = acquisition ? 'acquisition' : 'disposal'
    const link = acquisition ? 'from' : 'to'
    const pattern = new RegExp(String.raw`(?<![\p{L}])(${NAME})\s+${link}\s+(${CLUB})`, 'gu')
    for (const m of sentence.matchAll(pattern)) {
      // Cue words can be capitalised at the start of a sentence and get picked up with the name.
      const playerName = m[1].replace(/^(?:Signing|Sale|Disposal|Acquisition)s?\s+(?:of\s+)?/u, '').trim()
      const counterpartyName = m[2].replace(/\.$/, '')
      // Single words are too often not a person.
      if (!playerName.includes(' ') || NOT_A_NAME.test(playerName) || NOT_A_NAME.test(counterpartyName.replace(/^Manchester City\b/, 'City'))) continue
      const isLoan = /\bon loan\b|\bloan(?:ed)?\b/i.test(sentence)
      facts.set(`${direction}:${playerName}:${counterpartyName}`, {
        portal: portalId,
        sourceUrl: doc.sourceUrl,
        publishedAt: doc.publishedAt,
        title: doc.title,
        playerName,
        counterpartyName,
        direction,
        transferType: isLoan ? 'loan' : 'unknown',
        isLoan,
        loanOptionOrObligation: 'none',
        feeAmount: null,
        feeCurrency: null,
        feeStatus: 'unknown',
        effectiveDate: null,
        details: { form: doc.form, sentence: sentence.slice(0, 600), unverifiedPattern: true },
      })
    }
  }
  return [...facts.values()]
}

export interface SecResult {
  announcements: FilingAnnouncement[]
  facts: ExtractedTransferFact[]
  failures: { title: string; error: string }[]
  /** Set when nothing was requested because no contact address is configured. */
  skipped?: string
}

export async function fetchSecFacts(portalId: string, since: Date, contact: string | null = secContact()): Promise<SecResult> {
  const issuer = SEC_ISSUERS[portalId]
  if (!issuer) throw new Error(`No SEC issuer configured for portal "${portalId}"`)
  const result: SecResult = { announcements: [], facts: [], failures: [] }
  if (!contact) return { ...result, skipped: SEC_NO_CONTACT }

  const opts = { userAgent: `${FILINGS_USER_AGENT} ${contact}` }
  const cik = String(issuer.cik).padStart(10, '0')
  const submissions = await fetchFilingJson<SecSubmissions>(SEC_CHANNEL, `https://data.sec.gov/submissions/CIK${cik}.json`, opts)

  for (const filing of listSecFilings(submissions, since)) {
    const base = `https://www.sec.gov/Archives/edgar/data/${issuer.cik}/${filing.accession.replace(/-/g, '')}`
    const title = `${filing.form} ${filing.accession}`
    try {
      const index = await fetchFilingJson<{ directory: { item: { name: string }[] } }>(SEC_CHANNEL, `${base}/index.json`, opts)
      for (const name of documentsToRead(filing, index.directory.item.map((i) => i.name))) {
        const sourceUrl = `${base}/${name}`
        const rawText = htmlToText(await fetchFilingText(SEC_CHANNEL, sourceUrl, opts))
        result.announcements.push({ portal: portalId, sourceUrl, publishedAt: filing.filedAt, title, rawText })
        result.facts.push(...parseSecTransfers(rawText, { sourceUrl, publishedAt: filing.filedAt, title, form: filing.form }, portalId))
      }
    } catch (err) {
      result.failures.push({ title, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return result
}
