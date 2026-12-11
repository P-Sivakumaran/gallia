import { fetchFilingBuffer, fetchFilingJson } from './http.js'
import { extractTextFromPdfBuffer } from './pdfExtractor.js'
import type {
  ExtractedTransferFact,
  FeeStatus,
  FilingAnnouncement,
  LoanOptionOrObligation,
  TransferDirection,
  TransferType,
} from './types.js'

/**
 * S.S. Lazio transfer releases ("Comunicato stampa operazioni di mercato") through the 1Info
 * SDIR/storage portal run by Computershare. Lazio's own site bans scraping; 1Info stores the
 * same regulated releases as PDFs, one per player since mid-2019, with the fee, instalments,
 * bonuses and sell-on terms.
 *
 * Most releases from 2021 on are scanned images with no text layer. Scheduled ingest
 * reports those as failures and does not OCR them (that needs macOS Quick Look and
 * Tesseract). `npm run filings:ocr-lazio` is the one-off backfill for the scans.
 */
export const LAZIO_PORTAL_ID = 'lazio'
export const LAZIO_CHANNEL = '1info'
/** Lazio's issuer id (ndg) on 1Info. */
export const LAZIO_1INFO_NDG = 225

const LIST_URL = 'https://www.1info.it/PORTALE1INFO/API/Comunicati'
const PDF_BASE = 'https://www.1info.it/PdfViewer/PdfShow.aspx'
const PAGE_SIZE = 200

/** One row of the 1Info release list (only the fields Gallia reads). */
export interface OneInfoRow {
  ndg: number
  /** Unix seconds; null on a few old rows. */
  dataDiffusione: number | null
  data: number | null
  oggetto: string | null
  categoria: string | null
  /** File stem, e.g. "225_129091_2023_oneinfo". */
  pdf: string
}

interface OneInfoPage {
  recordsFiltered: number
  data: OneInfoRow[]
}

/** The DataTables request the portal's own page sends, newest first, filtered to one issuer. */
export function oneInfoListBody(ndg: number, start: number, length: number): string {
  const p = new URLSearchParams()
  p.set('draw', '1')
  const columns = ['', 'mittente', 'dataDiffusione', 'oggetto', '', '']
  columns.forEach((data, i) => {
    p.set(`columns[${i}][data]`, data)
    p.set(`columns[${i}][name]`, '')
    p.set(`columns[${i}][searchable]`, 'true')
    p.set(`columns[${i}][orderable]`, data === 'mittente' || data === 'dataDiffusione' ? 'true' : 'false')
    p.set(`columns[${i}][search][value]`, '')
    p.set(`columns[${i}][search][regex]`, 'false')
  })
  p.set('order[0][column]', '2')
  p.set('order[0][dir]', 'desc')
  p.set('start', String(start))
  p.set('length', String(length))
  p.set('search[value]', '')
  p.set('search[regex]', 'false')
  p.set('sdir1info', 'true')
  p.set('sdirTerzi', 'true')
  p.set('SearchFilter[emittente]', String(ndg))
  return p.toString()
}

export function oneInfoPdfUrl(pdf: string): string {
  const year = pdf.split('_')[2] ?? ''
  return `${PDF_BASE}?service=&type=comunicati&year=${year}&file=${encodeURIComponent(pdf)}.pdf`
}

export function isMarketRelease(title: string | null): boolean {
  return /operazioni di mercato/i.test(title ?? '')
}

const rowTime = (r: OneInfoRow) => new Date((r.dataDiffusione ?? r.data ?? 0) * 1000)

// ---------------------------------------------------------------------------
// Text clean-up and amounts

/**
 * The extractor splits glyph runs, so "Euro 1 7. 5 00.000,00", "201 9", "d al club" and
 * "30 / 06 / 2023" come out broken. Rejoin digits and the few split words that matter.
 */
export function normalizeLazioText(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/(\d)\s+(?=\d)/g, '$1')
    .replace(/(\d)\.\s+(?=\d)/g, '$1.')
    .replace(/(\d)\s*\/\s*(?=\d)/g, '$1/')
    .replace(/\bd al\b/g, 'dal')
    .replace(/\bdell a\b/g, 'della')
    .replace(/\bS\.\s?S\.\s?Lazio\b/g, 'S.S. Lazio')
    .replace(/\bdefintiivo\b/g, 'definitivo')
    .replace(/\bacquis i to\b/g, 'acquisito')
    .replace(/(\p{Ll}) ([çćčšžñ])(?=[\s,.]|$)/gu, '$1$2') // "Muri ç" -> "Muriç"
    .trim()
}

/** "7.000.000,00" -> 7000000; "1.000,00" -> 1000; "40" with milioni -> 40000000. */
export function parseItalianAmount(num: string, millions = false): number | null {
  const cleaned = num.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')
  const n = parseFloat(cleaned)
  if (!Number.isFinite(n)) return null
  return Math.round(millions ? n * 1_000_000 : n)
}

const AMOUNT =
  /(?:euro|€)\s*(\d[\d.,]*)\s*(milioni)?|(\d[\d.,]*)\s*(milioni\s+di\s+)?euro/i

function amountAfter(text: string, keyword: RegExp, window = 90): number | null {
  const k = keyword.exec(text)
  if (!k) return null
  const m = AMOUNT.exec(text.slice(k.index, k.index + k[0].length + window))
  if (!m) return null
  return m[1] ? parseItalianAmount(m[1], !!m[2]) : parseItalianAmount(m[3], !!m[4])
}

const NUMBER_WORDS: Record<string, number> = { una: 1, unica: 1, due: 2, tre: 3, quattro: 4, cinque: 5 }

const MONTHS_IT: Record<string, number> = {
  gennaio: 0, febbraio: 1, marzo: 2, aprile: 3, maggio: 4, giugno: 5,
  luglio: 6, agosto: 7, settembre: 8, ottobre: 9, novembre: 10, dicembre: 11,
}

/** "30 giugno 2021", "30/06/2023" -> Date (UTC). */
export function parseItalianDate(s: string): Date | null {
  const num = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (num) return new Date(Date.UTC(+num[3], +num[2] - 1, +num[1]))
  const word = s.match(/(\d{1,2})\s+([a-zà-ù]+)\s+(\d{4})/i)
  if (!word) return null
  const month = MONTHS_IT[word[2].toLowerCase()]
  return month === undefined ? null : new Date(Date.UTC(+word[3], month, +word[1]))
}

const DATE = String.raw`(\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}\s+[a-zà-ù]+\s+\d{4})`

// ---------------------------------------------------------------------------
// Parser

const PLAYER_STOP = String.raw`(?=\s*[,:.]|\s+(?:alla|al|dal|a favore|proveniente|il cui|ex art)\b)`
// A period ends the club, except "S.P.A.L. Srl" (the next word is the suffix) and
// "U.S. Salernitana" / "F.C. Girondins" (the period belongs to the initialism).
const CLUB_SUFFIX = String.raw`Srl|Spa|SpA|S\.r\.l|S\.p\.A|Sas`
const CLUB_INITIAL = String.raw`(?<!U\.S)(?<!U\.D)(?<!A\.C)(?<!F\.C)(?<!S\.S)(?<!S\.P)(?<!C\.F)`
const CLUB_STOP = String.raw`(?=,|\s+affiliat[oa]|\s+a fronte|\s+per un|\s+partecipante|${CLUB_INITIAL}\.\s+(?!${CLUB_SUFFIX}\b)|\.?$)`

/** Shorter than this, the PDF has no usable text layer and the backfill OCRs it. */
export const LAZIO_TEXT_LAYER_MIN = 40

/**
 * Lazio writes the other club as "club spagnolo RCD Mallorca" or "club Saudita Al Hilal".
 * The adjective is not part of the name. Masculine, because "club" is masculine.
 */
const CLUB_NATIONALITY =
  /^(?:saudita|spagnolo|francese|inglese|tedesco|portoghese|olandese|belga|turco|greco|serbo|croato|brasiliano|argentino|uruguaiano|svizzero|austriaco|danese|svedese|norvegese|polacco|rumeno|ungherese|russo|ucraino|americano|statunitense|messicano|marocchino|algerino|tunisino|egiziano|nigeriano|senegalese|ivoriano|ghanese|camerunese|qatariota|qatarino|emiratino)\s+/i

function clean(name: string): string {
  return name.replace(/\s+/g, ' ').replace(/[\s,.;:–-]+$/, '').trim()
}

function clubName(raw: string): string | null {
  const name = clean(raw.replace(CLUB_NATIONALITY, ''))
  return name.length >= 2 ? name : null
}

/**
 * Parse one Lazio market release. Older releases list several moves in one document
 * ("Acquisto a titolo definitivo ... Cessione a titolo ..."), so this returns one fact per move.
 * Returns [] for garbled or non-transfer text.
 */
export function parseLazioReleaseText(
  rawText: string,
  title = '',
  publishedAt = new Date(),
  sourceUrl = ''
): ExtractedTransferFact[] {
  const text = normalizeLazioText(rawText)
  // "calciatori" is not a substring of the singular, so match the shared stem.
  if (!/calciator/i.test(text)) return []

  const releaseDateMatch = text.match(new RegExp(`Formello,?\\s+${DATE}`, 'i'))
  const releaseDate = releaseDateMatch ? parseItalianDate(releaseDateMatch[1]) : null

  if (/seguenti calciatori/i.test(text)) {
    return parseRoundup(text, title, publishedAt, sourceUrl, releaseDate)
  }

  const segments = text
    .split(/(?=\b(?:Acquisto|Cessione) a titolo\b)/)
    .filter((s) => /calciator/i.test(s))

  const facts: ExtractedTransferFact[] = []
  for (const seg of segments) {
    const fact = parseSegment(seg, title, publishedAt, sourceUrl, releaseDate)
    if (fact) facts.push(fact)
  }
  return facts
}

/** A window round-up lists "Name, ceduto…" and "Name, contratto di lavoro acquisito…" with no "calciatore" before each name. */
function parseRoundup(
  text: string,
  title: string,
  publishedAt: Date,
  sourceUrl: string,
  releaseDate: Date | null
): ExtractedTransferFact[] {
  const name = String.raw`[\p{Lu}][\p{L}'’]+(?:-[\p{Lu}][\p{L}'’]+)?`
  const re = new RegExp(String.raw`(${name}(?:\s+${name}){0,6}),\s+(?:ceduto|contratto di lavoro acquisito)\b`, 'gu')
  const marks = [...text.matchAll(re)]
  const facts: ExtractedTransferFact[] = []
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].index ?? 0
    const end = i + 1 < marks.length ? (marks[i + 1].index ?? text.length) : text.length
    const fact = parseSegment(`calciatore ${text.slice(start, end)}`, title, publishedAt, sourceUrl, releaseDate)
    if (fact) facts.push(fact)
  }
  return facts
}

function parseSegment(
  seg: string,
  title: string,
  publishedAt: Date,
  sourceUrl: string,
  releaseDate: Date | null
): ExtractedTransferFact | null {
  const playerMatch = seg.match(new RegExp(String.raw`calciatore:?\s+([\p{L}'’ -]+?)${PLAYER_STOP}`, 'u'))
  const playerName = playerMatch ? clean(playerMatch[1]) : ''
  if (playerName.length < 3) return null

  // The first deal verb decides the direction; "La cessione definitiva prevede" also appears
  // in acquisitions, so it is not used.
  const verb = seg.match(/\b(acquisit[oi]|acquisto|riacquisto|ceduto|ceduti|cessione a titolo)\b/i)?.[1].toLowerCase()
  let direction: TransferDirection = 'unknown'
  if (verb) direction = /acquis|acquisto/.test(verb) ? 'acquisition' : 'disposal'

  const isLoan = /titolo temporaneo|temporaneamente|cessione temporanea/i.test(seg)
  const isFree = /\bgratuit[oa]\b/i.test(seg)

  let transferType: TransferType = isLoan ? 'loan' : 'permanent'
  if (!isLoan && isFree) transferType = 'free'

  let loanOptionOrObligation: LoanOptionOrObligation = 'none'
  if (isLoan) {
    if (/obbligo\s*di\s*(?:acquisizione|riscatto)/i.test(seg)) loanOptionOrObligation = 'obligation'
    else if (/diritto di opzione|con opzione|diritto di (?:convertire|riscatto|acquisire)/i.test(seg)) loanOptionOrObligation = 'option'
  }

  const counterpartyMatch = seg.match(
    new RegExp(
      String.raw`(?:(?:dal|al|a favore del)\s+club\s+|(?:a favore del|dalla|alla|al)\s+(?=\p{Lu}))(.+?)${CLUB_STOP}`,
      'u'
    )
  )
  const counterpartyName = counterpartyMatch ? clubName(counterpartyMatch[1]) : null

  let feeAmount: number | null = null
  let feeStatus: FeeStatus = 'unknown'
  if (isFree) {
    feeAmount = 0
    feeStatus = 'free'
  } else {
    feeAmount = amountAfter(seg, /importo fisso|corrispettivo|indennit\S* di formazione/i)
    if (feeAmount != null) feeStatus = 'disclosed'
  }

  const inst = seg.match(/in\s+(una|unica|due|tre|quattro|cinque|\d+)\s+(?:unica\s+)?(annualità|esercizi|rate|stagioni sportive)/i)
  const instalments = inst ? inst[0] : null
  const instalmentYears = inst ? (NUMBER_WORDS[inst[1].toLowerCase()] ?? parseInt(inst[1], 10)) : null

  const addOnsAmount =
    amountAfter(seg, /(?:fino ad un|per un|totale) massimo di/i, 40) ??
    amountAfter(seg, /corrispettivo variabile/i, 80)

  const sellOn = seg.match(/(?:pari al|del)\s+(\d{1,2})\s*%[^.]*?(?:futura|eventuale)/i)
  const sellOnPercent = sellOn ? parseInt(sellOn[1], 10) : null

  const contractMatch = seg.match(new RegExp(`contratto[^.]{0,160}?(?:fino al|scadrà il prossimo)\\s+${DATE}`, 'i'))
  const contractExpiresOn = contractMatch ? parseItalianDate(contractMatch[1]) : null

  return {
    portal: LAZIO_PORTAL_ID,
    sourceUrl,
    publishedAt,
    title,
    playerName,
    counterpartyName,
    direction,
    transferType,
    isLoan,
    loanOptionOrObligation,
    feeAmount,
    feeCurrency: feeAmount != null ? 'EUR' : null,
    feeStatus,
    instalments,
    instalmentYears,
    addOnsAmount,
    addOnsCurrency: addOnsAmount != null ? 'EUR' : null,
    sellOnPercent,
    contractExpiresOn,
    effectiveDate: releaseDate ?? publishedAt,
    capitalGainAmount: null,
    details: {
      rawTitle: title,
      instalments,
      instalmentYears,
      addOnsAmount,
      sellOnPercent,
      loanOptionOrObligation,
      // Who receives the sell-on share is not reliably stated; read the release.
      sellOnNote: sellOn ? sellOn[0] : null,
    },
  }
}

// ---------------------------------------------------------------------------
// Fetch

export interface LazioFetchResult {
  announcements: FilingAnnouncement[]
  facts: ExtractedTransferFact[]
  failures: { title: string; error: string }[]
}

/** Lazio's release list from 1Info, newest first, deduplicated (the API repeats each row). */
export async function listLazioReleases(since: Date): Promise<OneInfoRow[]> {
  const seen = new Map<string, OneInfoRow>()
  for (let start = 0; ; start += PAGE_SIZE) {
    const page = await fetchFilingJson<OneInfoPage>(LAZIO_CHANNEL, LIST_URL, {
      formBody: oneInfoListBody(LAZIO_1INFO_NDG, start, PAGE_SIZE),
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    })
    let older = false
    for (const row of page.data) {
      if (rowTime(row) < since) older = true
      else if (!seen.has(row.pdf)) seen.set(row.pdf, row)
    }
    if (older || page.data.length < PAGE_SIZE || start + PAGE_SIZE >= page.recordsFiltered) break
  }
  return [...seen.values()]
}

/** Fetch and parse Lazio market releases published on or after `since`. Read-only. */
export async function fetchLazioFacts(since: Date): Promise<LazioFetchResult> {
  const announcements: FilingAnnouncement[] = []
  const facts: ExtractedTransferFact[] = []
  const failures: { title: string; error: string }[] = []

  const rows = (await listLazioReleases(since)).filter((r) => isMarketRelease(r.oggetto))
  for (const row of rows) {
    const title = (row.oggetto ?? '').trim()
    const pdfUrl = oneInfoPdfUrl(row.pdf)
    const publishedAt = rowTime(row)
    let rawText = ''
    try {
      rawText = extractTextFromPdfBuffer(await fetchFilingBuffer(LAZIO_CHANNEL, pdfUrl))
    } catch (err) {
      failures.push({ title, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    announcements.push({ portal: LAZIO_PORTAL_ID, sourceUrl: pdfUrl, publishedAt, title, rawText, pdfUrl })
    if (rawText.trim().length < LAZIO_TEXT_LAYER_MIN) {
      failures.push({ title, error: 'scanned PDF with no text layer; needs OCR' })
      continue
    }
    const parsed = parseLazioReleaseText(rawText, title, publishedAt, pdfUrl)
    if (parsed.length === 0) failures.push({ title, error: 'text layer unreadable or no player move found' })
    facts.push(...parsed)
  }
  return { announcements, facts, failures }
}
