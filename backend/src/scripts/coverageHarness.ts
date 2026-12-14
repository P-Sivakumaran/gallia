/**
 * Phase A2 coverage harness (docs/news-scanner-plan.md): one week of transfer
 * news from the current RSS feeds vs NewsAPI.ai vs Mediastack.
 *
 *   npx tsx src/scripts/coverageHarness.ts snapshot [--backfill 7]
 *   npx tsx src/scripts/coverageHarness.ts report --from 2026-12-02 --to 2026-12-08 [--out file.md]
 *
 * snapshot
 *   - RSS: every run (feeds roll over, so run it every few hours).
 *   - NewsAPI.ai: each finished UTC day not yet fetched, back to --backfill days
 *     (default 1, i.e. yesterday). 1 token per page; the free pool is 2,000.
 *   - Mediastack: once per UTC day, latest articles (the free plan has no date filter).
 *
 * Keys are read from the login Keychain at run time (gallia-newsapi-ai,
 * gallia-mediastack) and never logged. A missing key skips that provider.
 *
 * Only headline, URL, host, language and time are stored: no article bodies
 * (the NewsAPI.ai free tier is non-commercial; Mediastack's terms bar storage
 * for display). Data lives outside the repo, in COVERAGE_DIR or
 * ~/Library/Application Support/gallia/coverage/<YYYY-MM-DD>/<provider>.jsonl.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import Parser from 'rss-parser'
import { DIRECT_FEEDS, RSS_FEEDS } from '../ingestion/sources/rss.js'
import {
  EVENT_REGISTRY_LANG,
  LANGS,
  PROVIDERS,
  TARGET_OUTLETS,
  buildReport,
  hostOf,
  renderMarkdown,
  type CoverageItem,
  type Lang,
  type Provider,
} from '../ingestion/coverage/coverage.js'

const DIR = process.env.COVERAGE_DIR ?? join(homedir(), 'Library', 'Application Support', 'gallia', 'coverage')
const NEWSAPI_PAGES = Number(process.env.COVERAGE_NEWSAPI_PAGES ?? 3)

/** Query words per language: the most specific transfer words, matched in titles. */
const QUERY_TERMS: Record<Lang, string[]> = {
  en: ['transfer', 'signing', 'loan deal', 'here we go'],
  es: ['fichaje', 'traspaso', 'cesión'],
  it: ['calciomercato', 'trattativa', 'cessione'],
  fr: ['mercato', 'transfert'],
  de: ['Transfer', 'Wechsel', 'Ablöse'],
  pt: ['transferência', 'contratação', 'reforço'],
}
// German was tried too: the category left 3 articles a day, so German stays unfiltered.
const SOCCER_ONLY: Lang[] = ['en']
const MEDIASTACK_TERM: Record<Lang, string> = {
  en: 'transfer', es: 'fichaje', it: 'calciomercato', fr: 'mercato', de: 'Transfer', pt: 'transferência',
}

function keychain(service: string): string | null {
  try {
    const v = execFileSync('security', ['find-generic-password', '-a', process.env.USER ?? '', '-s', service, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return v || null
  } catch {
    return null
  }
}

function validIso(raw: string | undefined): string | null {
  if (!raw) return null
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

const day = (d: Date) => d.toISOString().slice(0, 10)
const dayDir = (d: string) => join(DIR, d)

function write(d: string, provider: Provider, items: CoverageItem[]) {
  mkdirSync(dayDir(d), { recursive: true })
  if (items.length) appendFileSync(join(dayDir(d), `${provider}.jsonl`), items.map((i) => JSON.stringify(i)).join('\n') + '\n')
}

function marker(d: string, name: string) {
  return join(dayDir(d), `${name}.done`)
}

function log(msg: string) {
  console.log(`[coverage ${new Date().toISOString()}] ${msg}`)
}

// ---------------------------------------------------------------- RSS

async function snapshotRss(today: string) {
  const parser = new Parser({ timeout: 15_000, customFields: { item: [['source', 'source', { keepArray: true }]] } })
  const items: CoverageItem[] = []
  const feeds: Array<{ url: string; name: string; lang?: Lang }> = [...RSS_FEEDS, ...DIRECT_FEEDS]
  for (const feed of feeds) {
    try {
      const parsed = await parser.parseURL(feed.url)
      const lang = feed.lang ?? (feed.name.includes('Équipe') ? 'fr' : 'en')
      for (const it of parsed.items ?? []) {
        // Google News: <source url="https://www.skysports.com">Sky Sports</source>
        const src = (it as { source?: Array<{ $?: { url?: string } }> }).source
        const srcUrl = Array.isArray(src) ? src[0]?.$?.url : undefined
        items.push({
          provider: 'rss',
          feed: feed.name,
          title: it.title ?? '',
          url: it.link ?? '',
          host: hostOf(srcUrl) ?? hostOf(it.link),
          lang,
          // Some feeds (Bild) carry unparseable dates: one bad item must not drop the feed.
          publishedAt: validIso(it.pubDate) ?? new Date().toISOString(),
        })
      }
    } catch (err) {
      log(`rss ${feed.name}: ${(err as Error).message}`)
    }
  }
  write(today, 'rss', items)
  log(`rss: ${items.length} items from ${feeds.length} feeds`)
}

// ---------------------------------------------------------------- NewsAPI.ai

interface ErArticle { url: string; title: string; lang: string; dateTime: string; source?: { uri?: string } }

async function erPage(apiKey: string, query: Record<string, unknown>, page: number) {
  const res = await fetch('https://eventregistry.org/api/v1/article/getArticles', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...query,
      apiKey,
      articlesPage: page,
      articlesCount: 100,
      articlesSortBy: 'date',
      resultType: 'articles',
      dataType: ['news'],
      includeArticleBody: false,
      isDuplicateFilter: 'skipDuplicates',
      keywordLoc: 'title',
      keywordOper: 'or',
    }),
  })
  // Never log the request: the key is in the body.
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const j = (await res.json()) as { error?: string; articles?: { results: ErArticle[]; pages: number } }
  if (j.error) throw new Error(String(j.error).slice(0, 200))
  return j.articles ?? { results: [], pages: 0 }
}

async function erQuery(apiKey: string, feed: string, query: Record<string, unknown>): Promise<CoverageItem[]> {
  const out: CoverageItem[] = []
  for (let page = 1; page <= NEWSAPI_PAGES; page++) {
    const { results, pages } = await erPage(apiKey, query, page)
    for (const a of results) {
      out.push({
        provider: 'newsapi',
        feed,
        title: a.title,
        url: a.url,
        host: hostOf(a.url) ?? a.source?.uri ?? null,
        lang: a.lang,
        publishedAt: a.dateTime,
      })
    }
    if (page >= pages) break
  }
  return out
}

async function snapshotNewsapi(backfill: number) {
  const apiKey = keychain('gallia-newsapi-ai')
  if (!apiKey) return log('newsapi: no Keychain item gallia-newsapi-ai, skipped')
  for (let n = backfill; n >= 1; n--) {
    const d = day(new Date(Date.now() - n * 86_400_000))
    if (existsSync(marker(d, 'newsapi'))) continue
    const window = { dateStart: d, dateEnd: d }
    const items: CoverageItem[] = []
    try {
      for (const lang of LANGS) {
        // "transfer" is a generic word: without the soccer category, US college
        // "transfer portal" stories filled the English page cap on every day tested.
        const category = SOCCER_ONLY.includes(lang) ? { categoryUri: 'dmoz/Sports/Soccer' } : {}
        items.push(...(await erQuery(apiKey, `newsapi:${EVENT_REGISTRY_LANG[lang]}`, { ...window, ...category, keyword: QUERY_TERMS[lang], lang: EVENT_REGISTRY_LANG[lang] })))
      }
      // Outlet-scoped pass, one per language: the free tier allows 15 keywords per query.
      for (const lang of LANGS) {
        const outlets = TARGET_OUTLETS.filter((o) => o.lang === lang)
        if (!outlets.length) continue
        const keyword = [...new Set([...QUERY_TERMS[lang], ...QUERY_TERMS.en])].slice(0, 15)
        items.push(...(await erQuery(apiKey, `newsapi:outlets-${lang}`, { ...window, keyword, sourceUri: outlets.flatMap((o) => o.eventRegistryUris) })))
      }
    } catch (err) {
      log(`newsapi ${d}: ${(err as Error).message}; will retry next run`)
      continue
    }
    write(d, 'newsapi', items)
    writeFileSync(marker(d, 'newsapi'), new Date().toISOString())
    log(`newsapi ${d}: ${items.length} items`)
  }
}

// ---------------------------------------------------------------- Mediastack

async function snapshotMediastack(today: string) {
  if (existsSync(marker(today, 'mediastack'))) return
  const key = keychain('gallia-mediastack')
  if (!key) return log('mediastack: no Keychain item gallia-mediastack, skipped')
  const items: CoverageItem[] = []
  for (const lang of LANGS) {
    const params = new URLSearchParams({ access_key: key, keywords: MEDIASTACK_TERM[lang], languages: lang, categories: 'sports', sort: 'published_desc', limit: '100' })
    // HTTPS only. If the plan refuses HTTPS we stop rather than send the key in clear text.
    const res = await fetch(`https://api.mediastack.com/v1/news?${params}`)
    const j = (await res.json().catch(() => ({}))) as { error?: { code?: string; message?: string }; data?: Array<{ title: string; url: string; language: string; published_at: string; source?: string }> }
    if (j.error) return log(`mediastack: ${j.error.code ?? 'error'} ${j.error.message ?? ''}`.trim())
    for (const a of j.data ?? []) {
      items.push({ provider: 'mediastack', feed: `mediastack:${lang}`, title: a.title, url: a.url, host: hostOf(a.url), lang: a.language, publishedAt: new Date(a.published_at).toISOString() })
    }
  }
  write(today, 'mediastack', items)
  writeFileSync(marker(today, 'mediastack'), new Date().toISOString())
  log(`mediastack: ${items.length} items`)
}

// ---------------------------------------------------------------- report

function load(): CoverageItem[] {
  if (!existsSync(DIR)) return []
  const out: CoverageItem[] = []
  for (const d of readdirSync(DIR)) {
    for (const p of PROVIDERS) {
      const f = join(DIR, d, `${p}.jsonl`)
      if (!existsSync(f)) continue
      for (const line of readFileSync(f, 'utf8').split('\n')) if (line) out.push(JSON.parse(line) as CoverageItem)
    }
  }
  return out
}

function report(from: string, to: string, outFile?: string) {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`) + 86_400_000
  const items = load().filter((i) => {
    const t = Date.parse(i.publishedAt)
    return t >= start && t < end
  })
  const ran = PROVIDERS.filter((p) => items.some((i) => i.provider === p))
  const rssHosts = [...new Set(RSS_FEEDS.filter((f) => !f.name.startsWith('Google News')).map((f) => hostOf(f.url)).filter((h): h is string => !!h))]
  const md = renderMarkdown(buildReport(items, ran, rssHosts), `# Transfer news coverage, ${from} to ${to} (UTC)`)
  if (outFile) writeFileSync(outFile, md)
  console.log(md)
}

// ---------------------------------------------------------------- main

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const cmd = process.argv[2]
  if (cmd === 'snapshot') {
    const today = day(new Date())
    await snapshotRss(today)
    await snapshotNewsapi(Number(arg('backfill') ?? 1))
    await snapshotMediastack(today)
  } else if (cmd === 'report') {
    const from = arg('from')
    const to = arg('to') ?? day(new Date())
    if (!from) throw new Error('report needs --from YYYY-MM-DD')
    report(from, to, arg('out'))
  } else {
    console.error('usage: coverageHarness.ts snapshot [--backfill N] | report --from YYYY-MM-DD [--to YYYY-MM-DD] [--out file]')
    process.exit(2)
  }
}

main().catch((err) => {
  console.error(`[coverage] ${(err as Error).message}`)
  process.exit(1)
})
