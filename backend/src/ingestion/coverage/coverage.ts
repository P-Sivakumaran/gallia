/**
 * Pure logic for the Phase A coverage harness (docs/news-scanner-plan.md, A2).
 *
 * The harness snapshots three providers — the current RSS feeds, NewsAPI.ai and
 * Mediastack — and asks: for transfer stories in each language and at each
 * target outlet, what does each provider find, and what does only one find?
 *
 * Everything here is I/O-free so it can be unit-tested; collection lives in
 * src/scripts/coverageHarness.ts.
 */

export type Provider = 'rss' | 'newsapi' | 'mediastack'
export const PROVIDERS: Provider[] = ['rss', 'newsapi', 'mediastack']

export type Lang = 'en' | 'es' | 'it' | 'fr' | 'de' | 'pt'
export const LANGS: Lang[] = ['en', 'es', 'it', 'fr', 'de', 'pt']

/** One article as seen by one provider. No body text is stored. */
export interface CoverageItem {
  provider: Provider
  /** Which query or feed produced it, e.g. "Google News Transfers" or "newsapi:ita". */
  feed: string
  title: string
  url: string
  /** Publisher host, lowercased, no www. For Google News items, the <source url>. */
  host: string | null
  lang: string | null
  publishedAt: string
}

export interface Outlet {
  key: string
  name: string
  lang: Lang
  /** Hosts that count as this outlet (subdomains match too). */
  hosts: string[]
  /** Event Registry source URIs, verified with suggestSourcesFast on 2026-12-02. */
  eventRegistryUris: string[]
}

/** The twelve outlets named in task SCAN-A2. */
export const TARGET_OUTLETS: Outlet[] = [
  { key: 'marca', name: 'Marca', lang: 'es', hosts: ['marca.com'], eventRegistryUris: ['marca.com'] },
  { key: 'as', name: 'AS', lang: 'es', hosts: ['as.com'], eventRegistryUris: ['as.com'] },
  { key: 'gazzetta', name: 'Gazzetta dello Sport', lang: 'it', hosts: ['gazzetta.it'], eventRegistryUris: ['gazzetta.it'] },
  { key: 'corrieresport', name: 'Corriere dello Sport', lang: 'it', hosts: ['corrieredellosport.it'], eventRegistryUris: ['corrieredellosport.it'] },
  { key: 'lequipe', name: "L'Équipe", lang: 'fr', hosts: ['lequipe.fr'], eventRegistryUris: ['lequipe.fr'] },
  { key: 'kicker', name: 'Kicker', lang: 'de', hosts: ['kicker.de'], eventRegistryUris: ['kicker.de'] },
  { key: 'bild', name: 'Bild', lang: 'de', hosts: ['bild.de'], eventRegistryUris: ['bild.de', 'sportbild.bild.de'] },
  { key: 'abola', name: 'A Bola', lang: 'pt', hosts: ['abola.pt'], eventRegistryUris: ['abola.pt'] },
  { key: 'record', name: 'Record', lang: 'pt', hosts: ['record.pt'], eventRegistryUris: ['record.pt'] },
  { key: 'bbc', name: 'BBC', lang: 'en', hosts: ['bbc.co.uk', 'bbc.com', 'bbci.co.uk'], eventRegistryUris: ['bbc.com', 'bbc.co.uk'] },
  { key: 'sky', name: 'Sky Sports', lang: 'en', hosts: ['skysports.com'], eventRegistryUris: ['skysports.com'] },
  { key: 'guardian', name: 'The Guardian', lang: 'en', hosts: ['theguardian.com'], eventRegistryUris: ['theguardian.com'] },
]

/**
 * Headline words that mark a transfer story, per language. Applied to every
 * provider alike, so the comparison is not biased toward English. Production's
 * isTransferRelated() is English plus "mercato" only; that gap is itself a
 * finding the report states.
 */
export const TRANSFER_TERMS: Record<Lang, string[]> = {
  en: ['transfer', 'signing', 'signs', 'signed', 'bid', 'loan', 'here we go', 'medical', 'deal', 'fee', 'target', 'linked', 'swoop', 'move to', 'release clause'],
  es: ['fichaje', 'ficha', 'fichar', 'traspaso', 'cesión', 'cesion', 'mercado', 'oferta', 'cláusula', 'clausula', 'renovación', 'renovacion'],
  it: ['calciomercato', 'mercato', 'trattativa', 'cessione', 'acquisto', 'prestito', 'offerta', 'clausola', 'rinnovo', 'colpo'],
  fr: ['mercato', 'transfert', 'prêt', 'pret', 'recrue', 'offre', 'signe', 'clause'],
  de: ['transfer', 'wechsel', 'wechselt', 'ablöse', 'abloese', 'leihe', 'verpflicht', 'angebot', 'ausstiegsklausel', 'vertrag'],
  pt: ['transferência', 'transferencia', 'contratação', 'contratacao', 'reforço', 'reforco', 'empréstimo', 'emprestimo', 'proposta', 'mercado', 'cláusula', 'clausula'],
}

/** Event Registry uses ISO 639-3. */
export const EVENT_REGISTRY_LANG: Record<Lang, string> = { en: 'eng', es: 'spa', it: 'ita', fr: 'fra', de: 'deu', pt: 'por' }

export function normaliseLang(raw: string | null | undefined): Lang | null {
  if (!raw) return null
  const l = raw.toLowerCase()
  for (const lang of LANGS) {
    if (l === lang || l === EVENT_REGISTRY_LANG[lang] || l.startsWith(`${lang}-`)) return lang
  }
  return null
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

export function outletForHost(host: string | null): Outlet | null {
  if (!host) return null
  return TARGET_OUTLETS.find((o) => o.hosts.some((h) => host === h || host.endsWith(`.${h}`))) ?? null
}

function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/**
 * True if the headline reads as a transfer story in any of our languages.
 * With a known language, only that language's terms are used (plus English,
 * which non-English outlets borrow: "transfer", "deal").
 */
export function isTransferHeadline(title: string, lang: string | null): boolean {
  const text = ` ${fold(title)} `
  const known = normaliseLang(lang)
  const sets = known ? [TRANSFER_TERMS[known], TRANSFER_TERMS.en] : Object.values(TRANSFER_TERMS)
  // Terms must start at a word boundary ("bid" not "forbidden"); they may be
  // prefixes ("verpflicht" matches "verpflichtet").
  return sets.some((terms) => terms.some((t) => new RegExp(`(^|[^\\p{L}])${escape(fold(t))}`, 'u').test(text)))
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Google News titles end with " - Outlet Name". Strip it, then fold case,
 * accents and punctuation so the same headline matches across providers.
 */
export function normaliseTitle(title: string, provider?: Provider, feed?: string): string {
  let t = title
  if (provider === 'rss' && feed?.startsWith('Google News')) t = t.replace(/\s+[-–|]\s+[^-–|]+$/, '')
  return fold(t)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Identity used to decide that two providers found the same article. */
export function matchKey(item: CoverageItem): string {
  return normaliseTitle(item.title, item.provider, item.feed)
}

/** Drop repeats within one provider (same URL or same normalised title). */
export function dedupe(items: CoverageItem[]): CoverageItem[] {
  const seen = new Set<string>()
  const out: CoverageItem[] = []
  for (const item of items) {
    const keys = [`${item.provider}|u|${item.url}`, `${item.provider}|t|${matchKey(item)}`]
    if (keys.some((k) => seen.has(k))) continue
    keys.forEach((k) => seen.add(k))
    out.push(item)
  }
  return out
}

export interface ProviderCounts {
  total: number
  /** Found by this provider and no other provider in the run. */
  unique: number
}

export interface CoverageRow {
  label: string
  counts: Record<Provider, ProviderCounts>
  /** Found by every provider that ran. */
  all: number
  /** True when the current RSS feeds have no source for this outlet at all. */
  noBaseline?: boolean
}

export interface CoverageReport {
  providersRun: Provider[]
  transferItems: number
  byLang: CoverageRow[]
  byOutlet: CoverageRow[]
  otherHosts: Array<{ host: string; counts: Record<Provider, number> }>
}

function emptyCounts(): Record<Provider, ProviderCounts> {
  return { rss: { total: 0, unique: 0 }, newsapi: { total: 0, unique: 0 }, mediastack: { total: 0, unique: 0 } }
}

/**
 * Build the comparison. `rssOutletHosts` lists the hosts the current RSS feeds
 * reach directly, so outlets outside it are marked noBaseline rather than
 * scored as API wins.
 */
export function buildReport(
  raw: CoverageItem[],
  providersRun: Provider[],
  rssOutletHosts: string[],
): CoverageReport {
  const items = dedupe(raw).filter((i) => providersRun.includes(i.provider) && isTransferHeadline(i.title, i.lang))

  // key -> providers that found it
  const foundBy = new Map<string, Set<Provider>>()
  for (const i of items) {
    const k = matchKey(i)
    if (!foundBy.has(k)) foundBy.set(k, new Set())
    foundBy.get(k)!.add(i.provider)
  }

  const langRows = new Map<string, CoverageRow>()
  const outletRows = new Map<string, CoverageRow>()
  const allKeysPerRow = new Map<string, Set<string>>()
  const other = new Map<string, Record<Provider, number>>()

  const bump = (rows: Map<string, CoverageRow>, rowKey: string, label: string, i: CoverageItem) => {
    if (!rows.has(rowKey)) rows.set(rowKey, { label, counts: emptyCounts(), all: 0 })
    const row = rows.get(rowKey)!
    const k = matchKey(i)
    const by = foundBy.get(k)!
    row.counts[i.provider].total++
    if (by.size === 1) row.counts[i.provider].unique++
    const seenKey = `${rowKey}`
    if (!allKeysPerRow.has(seenKey)) allKeysPerRow.set(seenKey, new Set())
    const seen = allKeysPerRow.get(seenKey)!
    if (providersRun.every((p) => by.has(p)) && !seen.has(k)) {
      seen.add(k)
      row.all++
    }
  }

  for (const i of items) {
    const outlet = outletForHost(i.host)
    const lang = normaliseLang(i.lang) ?? outlet?.lang ?? null
    bump(langRows, `lang:${lang ?? '?'}`, lang ?? 'unknown', i)
    if (outlet) {
      bump(outletRows, `outlet:${outlet.key}`, outlet.name, i)
    } else if (i.host) {
      if (!other.has(i.host)) other.set(i.host, { rss: 0, newsapi: 0, mediastack: 0 })
      other.get(i.host)![i.provider]++
    }
  }

  const byOutlet = TARGET_OUTLETS.map((o) => {
    const row = outletRows.get(`outlet:${o.key}`) ?? { label: o.name, counts: emptyCounts(), all: 0 }
    row.noBaseline = !o.hosts.some((h) => rssOutletHosts.some((r) => r === h || r.endsWith(`.${h}`)))
    return row
  })

  const byLang = [...LANGS, 'unknown']
    .map((l) => langRows.get(`lang:${l === 'unknown' ? '?' : l}`))
    .filter((r): r is CoverageRow => !!r)

  const otherHosts = [...other.entries()]
    .map(([host, counts]) => ({ host, counts }))
    .sort((a, b) => sum(b.counts) - sum(a.counts))

  return { providersRun, transferItems: items.length, byLang, byOutlet, otherHosts }
}

function sum(c: Record<Provider, number>): number {
  return c.rss + c.newsapi + c.mediastack
}

export function renderMarkdown(report: CoverageReport, header: string): string {
  const ps = report.providersRun
  const head = `| | ${ps.map((p) => `${p} (unique)`).join(' | ')} | found by all |`
  const sep = `|---|${ps.map(() => '---:').join('|')}|---:|`
  const line = (r: CoverageRow) =>
    `| ${r.label}${r.noBaseline ? ' †' : ''} | ${ps.map((p) => `${r.counts[p].total} (${r.counts[p].unique})`).join(' | ')} | ${r.all} |`

  const out = [
    header,
    '',
    `Transfer headlines after de-duplication: ${report.transferItems}. Providers run: ${ps.join(', ')}.`,
    'A headline counts as a transfer story if it contains a transfer word for its language (the same test for every provider).',
    'Two providers "found the same article" when their normalised headlines match exactly, so overlap is a lower bound.',
    '',
    '## By language',
    '',
    head,
    sep,
    ...report.byLang.map(line),
    '',
    '## By target outlet',
    '',
    head,
    sep,
    ...report.byOutlet.map(line),
    '',
    '† No current RSS feed reaches this outlet directly, so API finds here show a gap in the baseline, not a head-to-head win. Google News can still surface it.',
    '',
    '## Top other hosts',
    '',
    `| host | ${ps.join(' | ')} |`,
    `|---|${ps.map(() => '---:').join('|')}|`,
    ...report.otherHosts.slice(0, 25).map((h) => `| ${h.host} | ${ps.map((p) => h.counts[p]).join(' | ')} |`),
    '',
  ]
  return out.join('\n')
}
