<p align="center"><img src="docs/images/gallia-desk.png" alt="The Gallia desk: live evidence ticker, open stories, and the model's Brier score" width="820"></p>

<p align="center">
  <a href="https://github.com/P-Sivakumaran/gallia/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/P-Sivakumaran/gallia/ci.yml?branch=main&style=flat-square&labelColor=0d1117&color=7de2ac&label=ci" alt="CI"></a>
  <img src="https://img.shields.io/badge/built_with-Next.js_%26_Express-7de2ac?style=flat-square&labelColor=0d1117" alt="Built with Next.js and Express">
  <img src="https://img.shields.io/badge/model-Python-7de2ac?style=flat-square&labelColor=0d1117" alt="Model in Python">
  <a href="docs/development.md"><img src="https://img.shields.io/badge/docs-read-7de2ac?style=flat-square&labelColor=0d1117" alt="Documentation"></a>
</p>

Football transfer rumours, each with a likelihood, the source trail behind it, and a public scorecard that checks those likelihoods against what happened.

> [!NOTE]
> Today's likelihoods come from a heuristic model, and the site labels them "model estimate · uncalibrated". A calibrated forecast is shown only once enough real outcomes exist to train on.

## What it does

- Gives every rumour a likelihood that it completes, with the reasons behind it.
- Shows the sources behind each rumour, with each source's tier.
- Scores itself in public. The scorecard shows the Brier score, the hit rate by likelihood band, and every resolved call, misses included.
- Has a claim page that shows who reported it first, who copied it, and what supports or contradicts it. Five copies of one report count as one source. This runs on seeded claims for now: live rumours don't feed it yet.
- Pulls rumours from RSS feeds in English and French, and players and clubs from Sportmonks.

![The scorecard: Brier score against a coin-flip baseline, and every resolved call](docs/images/gallia-scorecard.png)

## Try it

You need Node.js 20 or later, PostgreSQL, and Redis.

```sh
git clone https://github.com/P-Sivakumaran/gallia.git
cd gallia
npm install
cp backend/.env.example backend/.env       # set DATABASE_URL and MIGRATE_DATABASE_URL
cp frontend/.env.example frontend/.env.local
(cd backend && DATABASE_URL="$(grep ^MIGRATE_DATABASE_URL .env | cut -d= -f2- | tr -d '"')" npx prisma migrate dev)
npm run seed
npm run dev
```

The desk opens at http://localhost:3000, and the API runs at http://localhost:3001. Migrations run as a role that can change the schema, and the app runs as one that can't: `backend/prisma/roles.sql` sets that up. Without a `SPORTMONKS_API_KEY`, ingestion uses stub rumours, so it runs with no keys at all.

The optional scoring service is in `ml-service/`. [Development notes](docs/development.md) cover it, and how the backend falls back to the heuristic when it's off.

## Documentation

| Page | Read it to |
|---|---|
| [Development notes](docs/development.md) | see the stack, the API, how scoring works, and what has been built |
| [Development plan](docs/gallia-dev-plan.md) | see what's next and why |
| [Product direction](docs/gallia-product-direction.md) | learn the rules the product follows |
| [Forecasting methodology](docs/forecasting-methodology.md) | understand how a likelihood becomes a forecast |
| [Resolution rules](docs/resolution-rules.md) | learn when a rumour counts as done or failed |
| [Data sources](docs/data-sources.md) | see where the rumours come from |
| [Data retention](docs/data-retention.md) | see what is kept and for how long |

## License

No license yet, so all rights are reserved.

Gallia is built on [Next.js](https://nextjs.org), [Express](https://expressjs.com), [Prisma](https://www.prisma.io), [Recharts](https://recharts.org), [BullMQ](https://bullmq.io) and [scikit-learn](https://scikit-learn.org). It isn't affiliated with any club, league, or Sportmonks.
