import { describe, expect, it } from 'vitest'
import {
  buildReport,
  dedupe,
  hostOf,
  isTransferHeadline,
  matchKey,
  normaliseLang,
  normaliseTitle,
  outletForHost,
  renderMarkdown,
  type CoverageItem,
} from './coverage.js'

function item(over: Partial<CoverageItem>): CoverageItem {
  return {
    provider: 'newsapi',
    feed: 'newsapi:eng',
    title: 'Arsenal agree fee for striker transfer',
    url: 'https://example.com/a',
    host: 'example.com',
    lang: 'en',
    publishedAt: '2026-12-01T10:00:00Z',
    ...over,
  }
}

describe('isTransferHeadline', () => {
  it('matches per-language transfer words', () => {
    expect(isTransferHeadline('Calciomercato Juve: offerta per Kolo Muani', 'ita')).toBe(true)
    expect(isTransferHeadline('El Madrid prepara el fichaje de un central', 'es')).toBe(true)
    expect(isTransferHeadline('Bayern: Wechsel von Musiala ausgeschlossen', 'deu')).toBe(true)
    expect(isTransferHeadline('Benfica prepara contratação de avançado', 'por')).toBe(true)
    expect(isTransferHeadline('Mercato : le PSG vise un milieu', 'fr')).toBe(true)
  })

  it('folds accents', () => {
    expect(isTransferHeadline('Sporting confirma reforco para janeiro', 'pt')).toBe(true)
    expect(isTransferHeadline('Sporting confirma reforço para janeiro', 'pt')).toBe(true)
  })

  it('requires a word start, so "bid" does not match "forbidden"', () => {
    expect(isTransferHeadline('Forbidden chant leads to stadium ban', 'en')).toBe(false)
    expect(isTransferHeadline('Chelsea launch bid for winger', 'en')).toBe(true)
  })

  it('allows prefixes such as verpflicht-', () => {
    expect(isTransferHeadline('Dortmund hat ihn verpflichtet', 'de')).toBe(true)
  })

  it('rejects match reports', () => {
    expect(isTransferHeadline('Inter 2-1 Milan: Lautaro decide il derby', 'it')).toBe(false)
  })
})

describe('normaliseTitle / matchKey', () => {
  it('strips the Google News " - Outlet" suffix only for Google feeds', () => {
    const g = normaliseTitle('Arsenal agree fee for striker - Sky Sports', 'rss', 'Google News Transfers')
    expect(g).toBe('arsenal agree fee for striker')
    const direct = normaliseTitle('Man Utd - Liverpool preview', 'rss', 'BBC Sport')
    expect(direct).toBe('man utd liverpool preview')
  })

  it('matches the same headline across providers despite punctuation and accents', () => {
    const a = item({ provider: 'rss', feed: 'Google News Transfers', title: "Mercato : l'OM vise Gonçalo Ramos - L'Équipe" })
    const b = item({ provider: 'newsapi', title: "Mercato: l’OM vise Goncalo Ramos" })
    // Curly vs straight apostrophe both become a space.
    expect(matchKey(a)).toBe(matchKey(b))
  })
})

describe('hosts and outlets', () => {
  it('strips www and maps subdomains to the outlet', () => {
    expect(hostOf('https://www.marca.com/futbol/x.html')).toBe('marca.com')
    expect(outletForHost('sportbild.bild.de')?.key).toBe('bild')
    expect(outletForHost('bbc.co.uk')?.key).toBe('bbc')
    expect(outletForHost('notmarca.com')).toBeNull()
  })

  it('reads ISO 639-1 and 639-3 codes', () => {
    expect(normaliseLang('ita')).toBe('it')
    expect(normaliseLang('en-GB')).toBe('en')
    expect(normaliseLang('xx')).toBeNull()
  })
})

describe('dedupe', () => {
  it('drops repeats within a provider by URL or title, but not across providers', () => {
    const out = dedupe([
      item({ url: 'https://a/1' }),
      item({ url: 'https://a/1', title: 'Different title, same url transfer' }),
      item({ url: 'https://a/2' }), // same title
      item({ provider: 'rss', feed: 'BBC Sport', url: 'https://a/1' }),
    ])
    expect(out).toHaveLength(2)
    expect(out.map((i) => i.provider).sort()).toEqual(['newsapi', 'rss'])
  })
})

describe('buildReport', () => {
  const items: CoverageItem[] = [
    // Found by both.
    item({ provider: 'rss', feed: 'Sky Sports Transfers', host: 'skysports.com', url: 'https://skysports.com/1' }),
    item({ provider: 'newsapi', host: 'skysports.com', url: 'https://www.skysports.com/1?x' }),
    // Only the API, at an outlet with no RSS feed.
    item({ provider: 'newsapi', title: 'Calciomercato Inter, offerta per un difensore', host: 'gazzetta.it', lang: 'ita', url: 'https://gazzetta.it/1' }),
    // Only RSS.
    item({ provider: 'rss', feed: 'BBC Sport', title: 'Liverpool complete loan signing', host: 'bbc.co.uk', lang: null, url: 'https://bbc.co.uk/1' }),
    // Not a transfer story: dropped.
    item({ provider: 'newsapi', title: 'Inter 2-1 Milan: Lautaro decide il derby', host: 'gazzetta.it', lang: 'ita', url: 'https://gazzetta.it/2' }),
    // Other host.
    item({ provider: 'newsapi', title: 'Fichaje sorpresa en el Betis', host: 'estadiodeportivo.com', lang: 'spa', url: 'https://estadiodeportivo.com/1' }),
  ]
  const report = buildReport(items, ['rss', 'newsapi'], ['skysports.com', 'bbc.co.uk'])

  it('counts totals, unique finds and overlap per outlet', () => {
    const sky = report.byOutlet.find((r) => r.label === 'Sky Sports')!
    expect(sky.counts.rss).toEqual({ total: 1, unique: 0 })
    expect(sky.counts.newsapi).toEqual({ total: 1, unique: 0 })
    expect(sky.all).toBe(1)
    expect(sky.noBaseline).toBe(false)

    const gazzetta = report.byOutlet.find((r) => r.label === 'Gazzetta dello Sport')!
    expect(gazzetta.counts.newsapi).toEqual({ total: 1, unique: 1 })
    expect(gazzetta.noBaseline).toBe(true)

    const bbc = report.byOutlet.find((r) => r.label === 'BBC')!
    expect(bbc.counts.rss).toEqual({ total: 1, unique: 1 })
  })

  it('falls back to the outlet language when the provider gives none', () => {
    const en = report.byLang.find((r) => r.label === 'en')!
    expect(en.counts.rss.total).toBe(2)
  })

  it('drops non-transfer headlines and lists other hosts', () => {
    expect(report.transferItems).toBe(5)
    expect(report.otherHosts).toEqual([{ host: 'estadiodeportivo.com', counts: { rss: 0, newsapi: 1, mediastack: 0 } }])
  })

  it('renders markdown with the no-baseline marker', () => {
    const md = renderMarkdown(report, '# Coverage')
    expect(md).toContain('| Gazzetta dello Sport † |')
    expect(md).toContain('rss (unique) | newsapi (unique)')
  })
})
