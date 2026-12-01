import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentsToRead, fetchSecFacts, listSecFilings, parseSecTransfers, secContact, SEC_NO_CONTACT, type SecSubmissions } from './secEdgar.js'

// Everything here is synthetic: invented players, clubs and filing numbers.
const CONTACT = 'contact@example.invalid'
const doc = { sourceUrl: 'https://www.sec.gov/Archives/edgar/data/1549107/x/ex99-1.htm', publishedAt: new Date('2026-09-10T00:00:00Z'), title: '6-K 0000000000-26-000001', form: '6-K' }

const submissions: SecSubmissions = {
  filings: {
    recent: {
      accessionNumber: ['0000000000-26-000001', '0000000000-26-000002', '0000000000-26-000003', '0000000000-24-000004'],
      filingDate: ['2026-09-10', '2026-09-11', '2026-09-12', '2024-09-12'],
      form: ['6-K', 'SC 13G', '20-F', '6-K'],
      primaryDocument: ['cover6k.htm', 'x.htm', 'annual.htm', 'old.htm'],
    },
  },
}

afterEach(() => vi.unstubAllGlobals())

describe('secContact', () => {
  it('prefers the environment and never touches the Keychain then', () => {
    const keychain = vi.fn()
    expect(secContact({ SEC_CONTACT_EMAIL: ` ${CONTACT} ` }, keychain)).toBe(CONTACT)
    expect(keychain).not.toHaveBeenCalled()
  })

  it('falls back to the Keychain, and returns null when neither is set', () => {
    expect(secContact({}, () => `${CONTACT}\n`)).toBe(CONTACT)
    expect(secContact({}, () => { throw new Error('not found') })).toBeNull()
    expect(secContact({}, () => '')).toBeNull()
  })
})

describe('filing selection', () => {
  it('keeps only 6-K and 20-F filings since the date', () => {
    expect(listSecFilings(submissions, new Date('2026-01-01')).map((f) => f.form)).toEqual(['6-K', '20-F'])
  })

  it('reads the primary document and exhibit 99 pages', () => {
    const [filing] = listSecFilings(submissions, new Date('2026-01-01'))
    expect(documentsToRead(filing, ['cover6k.htm', 'tm1_ex99-1.htm', 'logo.jpg', 'ex10-1.htm'])).toEqual(['cover6k.htm', 'tm1_ex99-1.htm'])
  })
})

describe('parseSecTransfers', () => {
  it('reads signings, with several players in one sentence, and states no fee', () => {
    const facts = parseSecTransfers(
      'During the quarter we completed the signing of Jean Testard from Olympique Exemple and Tom Proto from Sporting de Muestra for a total of £60 million.',
      doc,
    )
    expect(facts.map((f) => [f.playerName, f.counterpartyName, f.direction])).toEqual([
      ['Jean Testard', 'Olympique Exemple', 'acquisition'],
      ['Tom Proto', 'Sporting de Muestra', 'acquisition'],
    ])
    for (const f of facts) {
      expect(f.feeAmount).toBeNull()
      expect(f.feeStatus).toBe('unknown')
      expect(f.details.sentence).toContain('£60 million')
    }
  })

  it('reads a sale, and marks a loan', () => {
    const [sale] = parseSecTransfers('Profit on disposal arose mainly from the sale of Max Muster to Beispiel United.', doc)
    expect(sale).toMatchObject({ playerName: 'Max Muster', counterpartyName: 'Beispiel United', direction: 'disposal', isLoan: false })
    const [loan] = parseSecTransfers('We signed Rui Amostra from Clube Exemplo on loan.', doc)
    expect(loan).toMatchObject({ direction: 'acquisition', isLoan: true, transferType: 'loan' })
  })

  it('stays silent on financial boilerplate and on ambiguous sentences', () => {
    for (const text of [
      'Revenue from Commercial Partners increased after we signed new agreements.',
      'Net cash from July to September reflects payments for players acquired in prior periods.',
      'The sale of Max Muster to Beispiel United funded the signing of Jean Testard from Olympique Exemple.',
      'Amounts transferred from Retained Earnings to Share Premium were immaterial.',
    ]) {
      expect(parseSecTransfers(text, doc), text).toEqual([])
    }
  })
})

describe('fetchSecFacts', () => {
  it('makes no request without a contact address', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const res = await fetchSecFacts('manchester_united', new Date('2026-01-01'), null)
    expect(res.skipped).toBe(SEC_NO_CONTACT)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('declares the contact to SEC hosts only and parses exhibits', { timeout: 20_000 }, async () => {
    const seen: { url: string; ua: string }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, ua: init.headers['User-Agent'] })
      if (url.includes('/submissions/')) return new Response(JSON.stringify(submissions))
      if (url.endsWith('index.json')) return new Response(JSON.stringify({ directory: { item: [{ name: 'ex99-1.htm' }] } }))
      return new Response(url.endsWith('ex99-1.htm') ? '<p>We completed the signing of Jean Testard from Olympique Exemple.</p>' : '<p>Cover page.</p>')
    }))
    const res = await fetchSecFacts('manchester_united', new Date('2026-09-12'), CONTACT)
    expect(res.failures).toEqual([])
    expect(res.facts.map((f) => f.playerName)).toEqual(['Jean Testard'])
    expect(seen[0].url).toBe('https://data.sec.gov/submissions/CIK0001549107.json')
    for (const r of seen) {
      expect(['data.sec.gov', 'www.sec.gov']).toContain(new URL(r.url).host)
      expect(r.ua).toContain(CONTACT)
    }
    expect(JSON.stringify(res)).not.toContain(CONTACT)
  })
})
