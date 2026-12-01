# Listed-club filing portals

Transfer fees, add-ons, sell-ons and contract ends from listed clubs' regulatory filings
(transfer ledger phase 2, `backend/src/transfers/filings/`).

## Policy (owner 2026-11-28)

**Model-first.** Maximize filing facts for the transfer ledger and fee model. Terms
`access` labels on each channel remain a factual survey, but HTTP no longer refuses
non-CLEARED channels. Prefer official regulator storage (OAM) when it works; club IR
sites and other hosts on the channel allow-list may be fetched for private modeling.

`portals.ts` records every channel with status and quoted wording. The shared HTTP client
(`http.ts`) requires a known channel and an allow-listed host, rate-limits per host (2 s),
and warns when `access !== CLEARED`. User-Agent:
`Gallia transfer research (+https://github.com/P-Sivakumaran/gallia)`.

Ledger write path: `npm run filings:ingest` (or daily scheduler cron `FILINGS_INGEST_CRON`,
default `15 3 * * *`) runs AMF + Juventus + Copenhagen OAM through `runListedClubFilingsIngest` →
`ingestFilingFact`. Idempotent; unmatched players go to admin review.

Statuses (factual only — not fetch bans):
- **CLEARED**: terms or an open licence allow automated reuse of the facts.
- **BLOCKED**: terms ban bots/scraping, or the site often blocks automated clients.
- **NEEDS_PERMISSION**: personal/non-commercial wording or consent required for public reuse.
- **UNKNOWN**: terms couldn't be read yet.

## Clubs (surveyed 2026-11-28)

| Club | Channel | Terms status | Built |
|---|---|---|---|
| Olympique Lyonnais (Eagle Football Group) | info-financiere.gouv.fr (DILA) | CLEARED | Parser + fetcher |
| Manchester United | SEC EDGAR | CLEARED | Candidate parser + fetcher, off in scheduled ingest until checked on real filings; `npm run filings:dry-run-sec` |
| Juventus | juventus.com IR (1Info preferred later) | BLOCKED (terms) | Parser + fetcher (model-first); `npm run filings:dry-run-juventus` |
| FC Copenhagen (Parken) | Finanstilsynet OAM public API | CLEARED | Parser + fetcher; buyer + profit impact (DKK), fee usually undisclosed |
| Lazio | 1Info / club site | UNKNOWN / BLOCKED (terms) | No |
| Benfica, FC Porto, Sporting CP | CMVM / club sites | UNKNOWN / NEEDS_PERMISSION | No |
| Ajax | AFM / club site | UNKNOWN / NEEDS_PERMISSION | No |
| Borussia Dortmund | Unternehmensregister | BLOCKED (CAPTCHA) | No |
| Celtic | FCA NSM / club | BLOCKED (terms) | Modeling fetch allowed; expect friction |
| Galatasaray, Fenerbahçe, Beşiktaş, Trabzonspor | KAP | BLOCKED (edge) | Modeling fetch allowed; may need MKK feed |

Dry runs: `npm run filings:dry-run -- [portalId] [since]` (AMF or DK); `filings:dry-run-juventus`.

## Next (coverage)

1. Lazio IR / CMVM / KAP fetchers (plan M1).
2. Clear UNKNOWN channels by reading terms in a browser — for the record, not as a stop.
3. SEC / Manchester United: run the dry run and read the matched sentences, then switch it on.

## SEC EDGAR setup

SEC requires a contact address in the User-Agent. Gallia reads it at run time from
`SEC_CONTACT_EMAIL`, or the Keychain:

```bash
security add-generic-password -a "$USER" -s gallia-sec-contact -w   # type the address at the prompt
cd backend && npm run filings:dry-run-sec -- 2025-06-01
```

Without either, the dry run and ingest skip EDGAR and say so. The address goes to SEC hosts only
and is never written to the database or logs. The parser is written against synthetic excerpts and
never records a fee. Once the dry run's matches look right, enable ingest with
`SEC_FILINGS_INGEST=true` or `npm run filings:ingest -- --include-sec`. Only the submissions
index's recent filings are read.
4. ESAP when live for one EU machine-readable route.
