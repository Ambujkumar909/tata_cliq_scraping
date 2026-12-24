# PriceLens

Competitive price intelligence for Tata CLiQ. Give it a Tata CLiQ product and it finds the same product on Myntra and Ajio, proves it is the same one, and compares price, details and size charts.

*Built by Ambuj Kumar*

## What it does

- **Exact product matching.** A pair counts as proven only when the garment in the photos matches too, not just the title.
- **Paste a link or upload a sheet.** One product at a time, or thousands of links from an Excel or CSV file.
- **One review list.** Pairs too close to call, sources that disagree and missing size charts go to a person, and the answer is remembered.
- **Full comparison report.** Price, offers, specifications, content, sizes and size charts, side by side.
- **Size charts lined up.** Tata CLiQ's and Myntra's charts are read automatically. For an Ajio listing, the chart comes from the same product on Myntra or the brand's other Myntra listings, always labelled with its source.
- **Runs by itself.** Upload a file once and the finished Excel follows. Prices, matches and charts are refreshed daily, and only doubtful items wait for a person.
- **Files from brands and data suppliers.** Fabric, fit, wash care and size charts from a brand's form, prices and stock from a supplier's file. Every row is checked and nothing is overwritten silently.
- **Fast lists.** Filter, sort and count over 10,000 products.
- **Excel and PDF exports.** Import results can also be written into a seller catalogue template.
- **Accounts.** Sign-in, two-factor codes, five roles, access limited by brand and category, and an audit log.

## How it is built

```
Browser ──▶ Next.js web (port 3000) ──▶ Fastify API (port 4010) ──▶ Tata CLiQ, Tata CLiQ Luxury
             sign-in pages, API proxy     matching, imports,          Myntra
                                          exports, accounts           Ajio
                                                │
                                                ▼
                                   Redis, or JSON files if Redis is not used
```

The browser never talks to the API directly. The web server forwards each call with a shared token and the signed-in session.

| Source | Search | Product details |
|---|---|---|
| **Tata CLiQ** | Yes | Yes. The main site is tried first, then luxury.tatacliq.com |
| **Myntra** | Yes | Yes |
| **Ajio** | Yes | Off by default. Size charts are pasted in, and fabric, fit and wash care can come from a brand's file |

Prices and matching work without Ajio's product pages. A missing value is shown as missing and never treated as a difference.

## How a match is decided

1. **Known pairs first.** A pair proven earlier is looked up again and re-checked, so search can be skipped.
2. **Search.** Several queries per shop, then a sweep of listings near the product's MRP when nothing is proven yet.
3. **Gates.** Brand, gender, garment type and fit must not contradict each other.
4. **Text evidence.** MRP, specifications, title, colour, model codes and description are weighed. Missing signals are left out, not scored as zero.
5. **Garment photos.** The garment is cut out of each photo and compared on shape and colour, using two small models that run on the server.
6. **Gate rescue.** A listing that failed only on garment type or fit wording can still pass, but only on near-certain photo proof.
7. **A wider look.** When nothing is proven, more listings at the same MRP are photo-checked. These are approved only at the strictest limit, and otherwise go to a reviewer.
8. **The other shop's match.** When only one shop has a proven listing, the other is searched with that listing's brand, title words, style code and photo: up to three more searches. What it finds must pass the same proof against Tata CLiQ's own product. `CROSS_SEARCH=false` turns it off.

**Shoes and bags** have stricter rules, because one brand's shoes share a price and a shape and differ by a swoosh or a number in the title:

- **Colour by place:** colour is read from the plain studio backdrop and compared cell by cell over the product, so a heel tab in another colour is seen. Two colourways are never approved on their shape.
- **All photos of both listings** are compared. The same photo in the same colours, with one listing's main photo among them and the same MRP, is proof, even when the product's own colour could not be read.
- **Shape alone** needs `WIDE_MIN`, or the ordinary limit when both titles carry the same model number.
- **The title:** different model numbers ("Elan 21", "Elan 22") or bag sizes (55 cm, 75 cm) are never approved, whatever the photos show. Shops that name two colours leave the pair to a reviewer.
- **Footwear words:** sandals, flats, loafers, heels, boots and shoes go on to the photos together, because shops file one pair under different words.

Each pair ends in one of these states:

| State | Meaning |
|---|---|
| `verified` | Proven by the photo rules |
| `human` | Confirmed by a reviewer |
| `review` | Too close to call, waiting for a reviewer |
| `none` | Not the same product. The nearest listing is kept for reference |
| `unchecked` | The photo check could not run, for example because the models are missing |

The main limits, all set in `apps/api/src/matching/matcher.mjs` and `apps/api/src/lib/garmentsim.mjs`:

| Setting | Code default | Used for |
|---|---|---|
| `GARMENT_DITTO` | 0.92 | Shape score to verify a pair |
| `GARMENT_DITTO_CONFLICT` | 0.95 | The same, when the two shops name the colour differently |
| `GARMENT_DITTO_SHIFTED` | 0.95 | The same, when the garment colour looks shifted |
| `GARMENT_DITTO_MRP_DIFF` | 0.96 | The same, when the MRPs differ |
| `GATE_RESCUE_MIN` | 0.94 | Photo proof needed to overrule the title |
| `WIDE_MIN` | 0.96 | Photo proof needed for listings found only by the wider look |
| `AUDIT_MIN` | 0.85 | Lowest score that goes to review (0.80 for shoes and bags) |
| `OBJECT_DE_MAX` | 6 | Largest colour difference for a shoe or bag approved on shape (3 when the shops name different shades) |
| `FAR_MAX` | 0.02 | Share of a shoe or bag whose colour may be missing from the other photo |

**What is remembered**

- **Proven pairs** are kept in a match registry and re-checked first next time.
- **"No match" answers** are kept for 7 days (`NO_DITTO_DAYS`), so the same search is not repeated.
- **Reviewer decisions** never expire. "Different" blocks that pair for good, and decisions can tighten the limits but not loosen them.

### One result per product

| Result | Meaning |
|---|---|
| `matched` | Proven on at least one shop |
| `review` | A close listing was found and waits for a person. It has no price and is not counted as a match |
| `no_match` | Both shops answered, and neither has a listing that could be proven |
| `not_checked` | A shop did not answer. It is never reported as "not sold there" |

### Where a value comes from

- Every price keeps its shop or file and the time it was read. After `PRICE_MAX_AGE_HOURS` it is shown as out of date.
- The newest reading is shown. When two current sources disagree, the product is flagged for a person with both values.
- A file never turns an unproven pair into a match.
- Every empty value has a reason, such as "Ajio's search does not give it". Fabric, fit and wash care of the same product on Myntra fill Ajio's gap with that source named, and are counted apart.

### New categories

Garment and colour words live in `apps/api/src/lib/taxonomy.mjs`. Add your own without touching code in `apps/api/data/taxonomy.custom.json`:

```json
{
  "GARMENT_RULES": [["lipstick", "\\blip\\s?sticks?\\b"]],
  "COLOR_FAMILY": { "seafoam": "green" }
}
```

## Measured accuracy

These figures come from the saved runs of September 29 and 30, 2026, scored against matches confirmed by eye.

| Run | Verified pairs | Wrong | Known matches verified | Including the review queue |
|---|---|---|---|---|
| 80 products (`audit-batch-80b-v2`) | 60 | 0, plus 1 that can't be proven | 59 of 81 (73%) | 64 of 81 (79%) |
| 80 held-out products (`audit-batch-heldout`) | 64 | 0 | 64 of 87 (74%) | 66 of 87 (76%) |

- The engine changed in October and December 2026, and there is no saved labelled run for those versions yet.
- The share of matches found is an upper estimate, because matches nobody has found are not in the list.

- **Shoes and bags:** no shoe was approved in the September runs. The rules for them have been tested on drawn near-twins only. `--rerun` measures them on 16 real shoe products and prints them on their own line. No bags are labelled yet: `--sheet` and `--check` cover them once saved results have some.
- **Searching one shop with the other's match:** in the two September runs, 19 of the 45 known matches missed were already proven on the other shop, so 19 is the most it can add there. `--rerun` prints how many it really adds.
- There is no labelled data for prices, stock, fabric or size charts, so their accuracy has not been measured.

### Measure it yourself

From `apps/api`:

```bash
npm run accuracy                                   # score the two labelled runs above
npm run accuracy -- --sheet 100 check.xlsx         # 100 random saved products, for a person to check
npm run accuracy -- --check check.xlsx             # score the filled sheet: matches, prices, MRP, sizes, fabric, charts
npm run accuracy -- --charts                       # size charts for Ajio products: share by route, and how right the brand route is
npm run accuracy -- --coverage                     # how much is filled in and current
npm run accuracy -- --rerun                        # match the held-out products and 15 more shoes again with today's engine, and score them
```

`--rerun` is the only one that asks the shops anything. It needs the photo models (`npm run models`), does one product at a time, and goes on where it stopped when you run it again.

## Set up

Needs Node 20.9 or later. Use Node 22, as the Docker images do: Node 20 stopped getting security fixes in April 2026, and Node itself makes the calls to the shops. The photo check needs two models, about 52 MB, downloaded once. The running server never downloads them.

### Local

```bash
# API, http://localhost:4010
cd apps/api
npm install
npm run models        # the two photo models, once
npm run ingest        # optional: about 2,000 CLiQ products for the catalogue
npm run match 150     # optional: compare some of them ahead of time
npm start

# Web, http://localhost:3000, in a second terminal
cd apps/web
npm install
npm run dev
```

Plain `npm start` does not read `.env`. Set variables in the shell, or run `node --env-file=../../.env src/server.mjs` from `apps/api`.

`npm run dev` answers on this computer only. To open the app from a phone or another computer on the same network, run `npm run dev:network` instead and visit `http://<this computer's address>:3000`. Use it only on a network you trust, because the page is not encrypted.

The web app uses Next.js 15.5 and React 19, which came in as one commit. To go back to Next.js 14.2 and React 18:

```bash
git revert $(git log -1 --format=%h --grep="^Next.js 15.5 and React 19")
npm install
```

Next.js 14.2 gets no more security fixes, and one open hole lets anyone who can reach the web server run code on it when it runs directly on Windows. After going back, run the web app in Docker only.

### Docker

1. Copy the settings file and fill in the secrets:

   ```bash
   cp .env.example .env
   # makes one random value; run it once for each secret
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Set `API_TOKEN`, `AUTH_SECRET` and `REDIS_PASSWORD`.

2. Start it with `docker compose up --build`, then open http://localhost:3000.

Put HTTPS in front of any real deployment. The production sign-in cookie is only accepted over a secure connection, though some browsers make an exception for localhost.

### First sign-in

With no accounts yet, the API prints a setup code in its log. Open the app, enter the code and create the owner account.

You can seed the owner instead by giving the API `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` on its first start. That password must be changed at first sign-in.

Five wrong passwords lock an email for 15 minutes, doubling each time up to a day. An email with no account gets the same answers and the same lock. An admin can unlock an account under **Admin**.

## Roles

| Role | Can do |
|---|---|
| **Owner** | Everything, including managing admins and other owners |
| **Admin** | Everything except managing owners |
| **Analyst** | Search, compare, import and export |
| **Reviewer** | Decide review pairs, read reports and imports, export |
| **Viewer** | Read reports and export them |

Any account can also be limited to certain brands or categories. Every API route names the permission it needs in `apps/api/src/auth/policy.mjs`, and a route that is missing from that table is refused.

## Settings

The settings you are most likely to change. `.env.example` explains the rest.

| Variable | Default | Purpose |
|---|---|---|
| `API_TOKEN` | none | Shared between the web server and the API. 32 or more characters in production |
| `AUTH_SECRET` | made locally in development | Protects two-factor secrets and the audit log. 32 or more characters in production |
| `REDIS_URL` | none | Saved data goes to JSON files in `CACHE_DIR` when Redis isn't reachable at start |
| `CACHE_DIR` | `apps/api/data` | Accounts, review decisions, the match registry and fallback files |
| `SCRAPE_RATE_MAX` | 60 | Requests per minute, per user, that make the API read the shops |
| `STRICT_SKU` | `true` | Reject pairs whose colour families conflict |
| `REPORT_TTL_HOURS` | 168 | How long a saved comparison is kept |
| `PRICE_REFRESH_HOURS` | 24 | Age after which a saved comparison is matched again on the next view or import |
| `PRICE_MAX_AGE_HOURS` | 24 | Age after which a price is shown as out of date |
| `RECENT_TTL_HOURS` | 48 | How long a pasted product stays in the recent list. 0 turns it off |
| `IMPORT_CONCURRENCY` | 4 | Products compared at the same time in an import |
| `IMPORT_PAUSE_AFTER` | 25 | An import pauses when one shop does not answer for this many products in a row |
| `AUTOMATION` | `on` | The daily refresh of prices, matches and charts. `off` turns it off |
| `AUTOMATION_EVERY_HOURS` | 24 | How often each automatic job runs |
| `AUTOMATION_MAX_PRODUCTS` | 1000 | Most products one automatic run reads |
| `AUTOMATION_RECHECK_DAYS` | 7 | How long a product without a match waits before it is searched again |
| `AUTOMATION_PAUSE_AFTER` | 5 | An automatic job pauses when one shop does not answer for this many products in a row |
| `IMPORT_MAX_ROWS` | 20000 | Largest sheet accepted |
| `IMPORT_JOB_TTL_HOURS` | 720 | How long finished imports are kept |
| `EXPORT_TEMPLATE` | none | Path to a seller catalogue template for import downloads |

## Using it

| Page | What it is for |
|---|---|
| `/` | Dashboard, catalogue, recent searches and the box for pasting a link |
| `/report/<id>` | One comparison in full |
| `/reports` | Every saved comparison, newest first |
| `/imports` | Every import, with progress, stop, resume and its Excel file |
| `/review` | Pairs waiting for a decision |
| `/account` | Password, two-factor codes and signed-in devices |
| `/admin/users`, `/admin/audit` | Users and the audit log |

### Saved comparisons

A comparison is saved and shown again instead of being rebuilt. After `PRICE_REFRESH_HOURS` it is matched again the next time it is opened or imported. Changing the engine version or the main match settings also triggers a new match. **Refresh live** matches again straight away.

### Importing a sheet

- Upload an `.xlsx`, `.xlsm` or `.csv`. Every cell of every sheet is searched for CLiQ links or product ids, so no fixed layout is needed.
- You see what was found before anything runs.
- The import runs in the background, is saved as it goes, and carries on after a restart.
- It pauses and says so when a shop stops answering. It asks again by itself after one, two and four hours, then finishes without that shop. Those products stay "not checked" and the automatic refresh asks again later. Resuming by hand goes on without the shop at once.
- It ends with a count of what is filled in and what is missing, per site and field.
- Long codes that Excel rounded are pointed out. They are never used for matching.
- A Myntra or Ajio link on the same row is used as a hint. It is looked at first and still has to pass the checks.
- The Excel keeps one output sheet per uploaded sheet and one row per uploaded row. Repeats and unavailable products are marked.
- Add `fresh=1` to the import call to run the engine again instead of reusing saved comparisons.

Time depends on the shops. The saved September runs took a typical 45 to 71 seconds per new product, three at a time, so a large sheet of new products takes hours.

### Automatic refresh

Three jobs run by themselves while the API is up, one product at a time and never beside an import:

| Job | What it reads again |
|---|---|
| `prices` | Products with a match whose price is out of date |
| `matches` | Products a shop did not answer for, and products without a match for a week |
| `charts` | Products whose Myntra page, the source of the size chart, could not be read |

When a shop refuses, the job stops, keeps the earlier answers with their dates, and asks again after 1, 2, 4, 8 and 24 hours. `GET /automation` shows each job's last and next run.

### Size charts for Ajio listings

Ajio's own chart is on a page that refuses the engine, so the first of these is used:

1. **Ajio's own chart**, when one was pasted in or came in a brand's file.
2. **The same product on Myntra.** Both listings must be proven to be this product.
3. **The brand's chart**, from at least three Myntra listings of the same brand, gender, category and fit that agree within 1 cm on every number shown. Garment and body measurements are kept apart, and a product whose fit is not known gets none.
4. **Missing:** it goes to the review list.

Routes 2 and 3 say how the garment is measured, not what Ajio publishes. They are shown with their source, never as Ajio's chart, and never used to report a size difference.

`/size-charts/missing` lists the charts still to add. Paste one from the product page: PriceLens shows what it read, asks what the chart doesn't say, and saves on confirmation.

### Files from brands and suppliers

1. Download a form from `/data-files/template.xlsx?kind=brand` or `?kind=supplier`. A supplier's own file works too when its headings are clear.
2. Send the file. The answer lists the rows accepted, each rejected row with its reason, and every value that would change.
3. Send it again with `confirm=true` to save. A saved file can be taken back.

A supplier's rows need the date and time they were read. Dates that could be read two ways are refused.

### Exports

| Sheet | What it holds |
|---|---|
| `Summary` | Filters used, coverage, price position, and results by category, gender and brand |
| `Comparison` | One row per product: prices, sizes, position, recommendation, notes on the data and links |
| `Details` | For imports: every value on each site, its source, or the reason it is empty |
| `Size Charts` | Each size and measurement beside its proven matches, with the difference, and the chart to use for the Ajio listing |
| `Filled and missing` | For imports: how many values are filled in or missing, per site and field, and why |

Only proven matches show a price. Other cells say why they are empty, such as "Waiting for review", "No match found" or "Not fully checked". The PDF uses the same filters and rows.

## API

All routes sit under `/api` and need a signed-in session, apart from health and sign-in.

| Area | Routes |
|---|---|
| **Products** | `GET /resolve?url=` · `GET /products` · `GET /products/:id` · `GET /products/:id/report` (`?refresh=true`) · `POST /products/:id/match` · `/prefetch` · `/suggest` · `POST /listings/:platform/:id/sizes` |
| **Lists** | `GET /browse` (filters, sorting, counts) · `GET /reports` · `GET /recent` · `DELETE /recent/:id` · `GET /brands` · `GET /stats` · `GET /insights` |
| **Size charts** | `GET /products/:id/size-chart` · `GET /size-charts` · `GET /size-charts/missing` · `POST /size-charts/preview` · `POST /size-charts` · `DELETE /size-charts/:id` |
| **Data files** | `GET /data-files/template.xlsx` · `POST /data-files` (`?confirm=true`) · `GET /data-files` · `GET /data-files/conflicts` · `DELETE /data-files/:id` |
| **Automatic work** | `GET /automation` |
| **Review** | `GET /review/items` · `POST /review/items/answer` · `GET /review` · `POST /review/verdict` · `GET /review/verdicts` |
| **Imports** | `GET /import/template.xlsx` · `POST /import` (`?dryRun=true`, `?fresh=1`) · `GET /import` · `GET /import/:id` · `POST /import/:id/cancel` · `/resume` · `GET /import/:id/export.xlsx` (`?format=pricelens`) |
| **Exports** | `GET /export/facets` · `/preview` · `/comparisons.xlsx` · `/comparisons.pdf` |
| **Account** | `/auth/*`: setup, login, two-factor, password, reset, sessions |
| **Admin** | `/admin/users` · `/admin/roles` · `/admin/scopes` · `/admin/audit` · `/admin/audit/verify` |
| **System** | `GET /health` · `GET /cache` · `GET /telemetry` · `POST /charts/harvest` |

A failed request answers `{ "error": code, "message": sentence }`. Codes are stable, and the detail is in the server log. The reason codes are in `apps/api/src/lib/reasons.mjs`.

## Project layout

```
apps/
  api/
    src/
      accuracy/   the check sheet and its scoring
      auth/       accounts, sessions, roles, access by brand and category, audit log
      cache/      saved comparisons, jobs and shop responses
      export/     Excel, PDF and catalogue template
      import/     sheet reading, background jobs, brand and supplier files, blank forms
      lib/        words and categories, photo comparison, request pacing, helpers
      matching/   gates and evidence, matcher, match registry, review decisions, size charts, supplied data, report
      routes/     API routes
      sources/    Tata CLiQ, Myntra, Ajio
      browse.mjs  the filtered product list
      store.mjs   products and comparisons in memory
    scripts/      catalogue loading, accuracy runs, checks
    test/         automated tests
    data/         labelled products and saved accuracy runs
  web/
    app/          pages and the API proxy
    components/   screens and dialogs
```

## Tests and tools

From `apps/api`:

```bash
npm test                              # automated tests
node scripts/run-batch.mjs 80 out.xlsx    # compare 80 random live products
npm run accuracy                      # see Measured accuracy
node scripts/stress-import.mjs 10000  # a whole 10,000-product import with a crash in it, against stand-in shops
```

## Known limits

- **Price freshness:** shop search answers are reused for up to 12 hours. The price keeps the time it was really read, and **Refresh live** reads it again.
- **Ajio's sizes and stock** are not in its search results. They stay missing until a file or a person brings them in. Fabric, fit and wash care come from the same product on Myntra where there is one.
- **Brand size charts** have not been checked against real charts yet. `npm run accuracy -- --charts` does it on your saved results.
- **One server process:** products, jobs and matches are held in memory, so run a single copy of the API.
- **Outside changes:** the shops' web addresses used here are undocumented and can change or refuse requests at any time.
- **No public barcode:** the shops don't publish one, so some pairs can't be proven either way.

## Responsible use

Prices are read from public shop pages for internal price comparison. Check each shop's terms before using this commercially, keep request rates low, and use official product feeds where you can get them.
