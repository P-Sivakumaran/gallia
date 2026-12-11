import { describe, expect, it } from 'vitest'
import {
  isMarketRelease,
  normalizeLazioText,
  oneInfoListBody,
  oneInfoPdfUrl,
  parseItalianAmount,
  parseItalianDate,
  parseLazioReleaseText,
} from './lazio.js'
import { LAZIO_RELEASES as R } from './lazio.fixtures.js'

const day = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null

function parseOne(key: keyof typeof R) {
  const r = R[key]
  const facts = parseLazioReleaseText(r.text, r.title, new Date(r.date), oneInfoPdfUrl(r.pdf))
  return facts
}

describe('Lazio text helpers', () => {
  it('rejoins glyph-split numbers, dates and words', () => {
    expect(normalizeLazioText('Euro 1 7. 5 00.000,00 e 30 / 06 / 2023, 1 2 luglio 201 9, d al club')).toBe(
      'Euro 17.500.000,00 e 30/06/2023, 12 luglio 2019, dal club'
    )
  })

  it('reads Italian amounts', () => {
    expect(parseItalianAmount('7.000.000,00')).toBe(7_000_000)
    expect(parseItalianAmount('1.000,00')).toBe(1000)
    expect(parseItalianAmount('40', true)).toBe(40_000_000)
    expect(parseItalianAmount('2,5', true)).toBe(2_500_000)
  })

  it('reads Italian dates', () => {
    expect(day(parseItalianDate('30 giugno 2021'))).toBe('2021-06-30')
    expect(day(parseItalianDate('30/06/2023'))).toBe('2023-06-30')
    expect(parseItalianDate('30 foo 2021')).toBeNull()
  })

  it('keeps only market releases', () => {
    expect(isMarketRelease('Comunicato stampa operazioni di mercato Ivan Provedel')).toBe(true)
    expect(isMarketRelease('Comunicato stampa post Assemblea 27.10.2026')).toBe(false)
    expect(isMarketRelease(null)).toBe(false)
  })
})

describe('1Info request shape', () => {
  it('filters the list to one issuer and sorts newest first', () => {
    const p = new URLSearchParams(oneInfoListBody(225, 200, 200))
    expect(p.get('SearchFilter[emittente]')).toBe('225')
    expect(p.get('order[0][column]')).toBe('2')
    expect(p.get('columns[2][data]')).toBe('dataDiffusione')
    expect(p.get('order[0][dir]')).toBe('desc')
    expect(p.get('start')).toBe('200')
  })

  it('builds the stored-PDF link from the file stem', () => {
    expect(oneInfoPdfUrl('225_129091_2023_oneinfo')).toBe(
      'https://www.1info.it/PdfViewer/PdfShow.aspx?service=&type=comunicati&year=2023&file=225_129091_2023_oneinfo.pdf'
    )
  })
})

describe('parseLazioReleaseText on real releases', () => {
  it('Milinkovic-Savic: permanent disposal, €40m in two instalments', () => {
    const [f, ...rest] = parseOne('milinkovic')
    expect(rest).toHaveLength(0)
    expect(f.playerName).toBe('Milinkovic Savic Sergej')
    expect(f.counterpartyName).toBe('Al Hilal SFC')
    expect(f.direction).toBe('disposal')
    expect(f.transferType).toBe('permanent')
    expect(f.feeAmount).toBe(40_000_000)
    expect(f.feeStatus).toBe('disclosed')
    expect(f.instalmentYears).toBe(2)
    expect(day(f.effectiveDate)).toBe('2023-07-19')
  })

  it('Lazzari: acquisition with fee, four instalments and bonuses', () => {
    const [f] = parseOne('lazzari')
    expect(f.playerName).toBe('Manuel Lazzari')
    expect(f.counterpartyName).toBe('S.P.A.L. Srl')
    expect(f.direction).toBe('acquisition')
    expect(f.feeAmount).toBe(11_000_000)
    expect(f.instalmentYears).toBe(4)
    expect(f.addOnsAmount).toBe(4_000_000)
  })

  it('Castellanos: amount written in milioni, no named club', () => {
    const [f] = parseOne('castellanos')
    expect(f.direction).toBe('acquisition')
    expect(f.feeAmount).toBe(15_000_000)
    expect(f.addOnsAmount).toBe(4_000_000)
    expect(f.counterpartyName).toBeNull()
  })

  it('Muriqi: split digits in the fee and a 5% sell-on clause', () => {
    const [f] = parseOne('muriqi')
    expect(f.playerName).toBe('Vedat Muriç')
    expect(f.feeAmount).toBe(17_500_000)
    expect(f.addOnsAmount).toBe(2_500_000)
    expect(f.sellOnPercent).toBe(5)
  })

  it('Spizzichino: free permanent disposal', () => {
    const [f] = parseOne('spizzichino')
    expect(f.direction).toBe('disposal')
    expect(f.transferType).toBe('free')
    expect(f.feeAmount).toBe(0)
    expect(f.feeStatus).toBe('free')
  })

  it('Casale: loan out with a fee and a conditional obligation to buy', () => {
    const [f] = parseOne('casale')
    expect(f.playerName).toBe('Nicolò Casale')
    expect(f.counterpartyName).toBe('Bologna FC')
    expect(f.direction).toBe('disposal')
    expect(f.isLoan).toBe(true)
    expect(f.loanOptionOrObligation).toBe('obligation')
    expect(f.feeAmount).toBe(1_500_000)
  })

  it('July 2018 round-up: one fact per move', () => {
    const facts = parseOne('multi2018')
    expect(facts.length).toBeGreaterThanOrEqual(5)
    const durmisi = facts.find((f) => f.playerName === 'Durmisi Riza')
    expect(durmisi?.feeAmount).toBe(7_000_000)
    expect(durmisi?.counterpartyName).toBe('Real Betis Siviglia Balompie')
    expect(day(durmisi?.contractExpiresOn)).toBe('2023-06-30')
    const felipe = facts.find((f) => f.playerName.startsWith('Felipe Anderson'))
    expect(felipe?.direction).toBe('disposal')
    expect(felipe?.feeAmount).toBe(31_000_000)
  })

  it('returns nothing for text without a player', () => {
    expect(parseLazioReleaseText('Comunicato stampa post Assemblea')).toEqual([])
  })
})
