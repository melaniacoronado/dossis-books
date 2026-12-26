# Dossis Books: POS profitability analytics

**Drop in the day's point-of-sale export and see what the coffee shop actually earned.**

Built for [Dossis](https://www.instagram.com/dailydossis/), a specialty coffee shop in San Pedro Garza García, Mexico. The POS reports revenue. It doesn't know what a drink costs to make, so it can't tell you whether a good sales day was a profitable one. This app joins the two.

[![Tests](https://github.com/melaniacoronado/dossis-books/actions/workflows/tests.yml/badge.svg)](https://github.com/melaniacoronado/dossis-books/actions/workflows/tests.yml)

**[Open the demo](https://dossis-books.vercel.app/?demo)**: fictional sales, no account needed. The interface is in Spanish, for the people who use it, and so are the identifiers in the code.

![Daily margin screen, with fictional demo data](./docs/daily-margin.jpg)

## What it does

| Screen | Question it answers |
|---|---|
| **Hoy** (Today) | What was the gross profit, where did it come from, and did the day cover fixed costs? |
| **Productos** (Products) | Which items earn the money, and at what margin? |
| **Catálogo** (Catalog) | What does each recipe cost, and what is still missing a cost? |
| **Histórico** (History) | How do the days compare? |
| **Alertas** (Alerts) | What needs attention, ranked by the money at stake? |
| **Gastos** (Expenses) | How much has to be sold per day to break even? |

![Product detail, with fictional demo data](./docs/products.jpg)

## How it works

```
cost spreadsheet ──(Python / pandas)──► data/catalogo.js   107 recipes
                                               │
POS export (CSV) ──► browser: parse, match, cost ──► daily margin
                                               │
                                       Supabase (Postgres + RLS)
```

1. **Import.** The browser parses the CSV. Re-uploading a day replaces it, so nothing is counted twice.
2. **Match.** Each ticket line resolves to a recipe by product, size and temperature. Flavored lattes have no recipe of their own: they are the base latte plus a syrup shot.
3. **Cost.** Ingredients, milk and paid extras are added up, then card commission and VAT:

   ```
   cost   = (ingredients + price × 2.5% commission) × 1.16 VAT
   profit = price − cost
   ```

4. **Report.** Lines are grouped by product, category and hour, then compared with the break-even target.

## Engineering notes

### Costing milk per milliliter

The shop's spreadsheet priced nearly every drink as if it used oat milk, the most expensive one. The app reads the milk the customer actually ordered and prorates its price per liter over each recipe's milliliters. On one real day that correction was worth $110 MXN of profit the spreadsheet had hidden. It also means one price change updates every recipe.

### Unknown is not free

An item with no recorded cost would look like pure profit. Those lines are left out of the margin, and the app always states how much of the day's revenue the number covers. Approximations, such as a ticket that doesn't name a milk, are labeled as such.

### Storage behind one interface

The app talks to a small storage object with three implementations: Supabase, `localStorage`, and the in-memory demo. Without Supabase credentials it runs entirely in one browser.

### Re-uploading a day can't lose sales

Replacing a day means deleting its rows and inserting the new ones. Done from the browser, a dropped connection in between would erase the day. A Postgres function does both in one transaction, so either the new day is stored whole or the old one stays. It runs with the caller's permissions, so row-level security still applies.

### Access control

Supabase's anon key ships in the browser by design, so row-level security is the gate: sales and settings are readable only with a signed-in session. The page itself and the recipe catalog are public static files.

## Stack

Vanilla JavaScript with no build step · Supabase (Postgres, Auth, RLS) · Python, pandas and openpyxl for the catalog · Vercel

## Running it locally

```bash
python3 tools/servidor.py
```

Open <http://localhost:4173/?demo> for the demo. To use your own database, run [`supabase/esquema.sql`](./supabase/esquema.sql) and put the project URL and anon key in `data/config.js`. Leave both empty to store data in the browser only.

The cost spreadsheet is not in the repo. With one in `costos/`, this rebuilds the catalog:

```bash
pip3 install pandas openpyxl
python3 tools/generar_catalogo.py
```

## Tests

```bash
node --test tests/*.test.js
```

They cover the costing engine with a small made-up catalog, so every expected value can be checked by hand, plus CSV import, backups and storage. No dependencies to install. CI also applies the schema to a clean Postgres and checks that a failed upload leaves the stored sales alone and that anonymous users can't read them.

## Project layout

```
index.html, style.css            the page
app.js      screens and events
motor.js    costing engine: no DOM, no storage
almacen.js  storage: Supabase, browser, demo
data/       generated recipe catalog, menu prices, config, demo data
tools/      catalog generator, local server
supabase/   schema, RLS policies, upload function
tests/      costing engine, storage and database tests
docs/       user manual, screenshots
```

## Limits

- **One shop.** Product mapping and menu prices are Dossis's own.
- **One POS format.** It reads the items export from Polotab.
- **Gross profit.** Fixed costs feed the break-even target; they aren't subtracted from the daily figure.
- **Flat commission.** The export doesn't include the payment method, so 2.5% applies to every sale.
- **The interface has no automated tests.** They cover the calculation, storage and database.

The full user manual is in [`docs/manual.md`](./docs/manual.md).
