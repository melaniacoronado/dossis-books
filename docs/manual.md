# Dossis Books user manual

An app that shows how much the shop earned each day. It matches the Polotab sales report against the cost spreadsheet and the current menu. The interface is in Spanish, so button and screen names appear here as they do on screen.

## How to use it

1. Open the app.
2. Drag in the `items_sales.csv` file from Polotab, or use **Cargar venta del día** (load the day's sales).
3. Done.

**Back up from time to time** from the `···` menu → *Exportar respaldo*. It downloads a `.json` file with every day and setting, which can be loaded again with *Importar respaldo*.

## Where the data lives

With Supabase credentials in `data/config.js`, everything is stored in the cloud and available from any device. Without them the app works the same, but only saves in that browser.

### Publishing the app

1. **Supabase** → create a project → SQL Editor → paste and run [`supabase/esquema.sql`](../supabase/esquema.sql)
2. Authentication → Users → **Add user**, to create your account
3. Authentication → turn off public sign-ups. This matters: the policies let in anyone who has an account
4. Settings → API → copy **Project URL** and **anon public** into `data/config.js` *(the `service_role` key never goes there)*
5. **Vercel** → Import Git Repository → framework **Other** → Deploy

The page and `data/catalogo.js` (with the cost per recipe) are public. Sales and expenses are not: they live in Supabase and require signing in.

The first time the connected app is opened, it uploads whatever was saved in the browser.

## The six screens

| Screen | Purpose |
|---|---|
| **Hoy** (Today) | The day's profit, where it came from, and at what time |
| **Productos** (Products) | Item by item, sortable and filterable |
| **Catálogo** (Catalog) | What still needs a cost, and the costs entered by hand |
| **Histórico** (History) | Every loaded day, to compare |
| **Alertas** (Alerts) | What to check, sorted by money at stake, plus trends |
| **Gastos** (Expenses) | Monthly fixed costs and how much has to be sold per day |

## How cost is calculated

Same as the spreadsheet:

```
cost   = (ingredients + sale price × 2.5% commission) × 1.16 VAT
profit = sale price − cost
```

### When the entered cost already includes VAT or commission

The formula assumes ingredients are **net**. If the number already includes them, as with a supplier invoice that comes with VAT, the app would add them again.

That's what **El costo ya trae · IVA · comisión** is for, on every Catálogo card and in the recipe table. Turn on whichever applies and it stops being added:

| Flags | $17 brownie sold at $39 |
|---|---:|
| none | $20.85 |
| VAT | $18.13 |
| VAT and commission | $17.00 |

With VAT on, the commission **still** carries its own: it's a separate bank charge, billed with tax.

Revenue always comes from Polotab's `Total`, which already includes modifier charges. The app builds the cost.

### Milk

The spreadsheet's `COSTO BRUTO` for nearly every drink **assumes oat milk**, the most expensive one. The app takes the milk the customer actually ordered and swaps the cost. That's why margins here are higher than in the spreadsheet, and they are the real ones.

It knows five milks: whole, lactose-free (light), almond, oat and coconut. They all work the same way: enter the price per liter in **Catálogo → Precio de las leches**, and the app prorates it per milliliter by drink size. Changing one price updates every recipe.

**The milliliters come from the spreadsheet**, from the `LECHE` column of `Costeo de Bebidas`. They can be corrected one by one in the *Leche ml* column of the recipe table. Giving ml to a drink that has no milk adds milk to it.

The first four milks start with the spreadsheet price, shown in gray. Type over it to use another, and clear the field to go back. **Coconut isn't in the spreadsheet**, so until its price is entered it isn't offered as an option, and drinks that ask for it are costed with the base milk and marked as approximate.

### Flavored lattes

Vanilla, Caramel, Salted Caramel, Honey, Salted Honey and Cinnamon Latte have no row of their own in the spreadsheet. The app builds them as **base latte + one syrup shot**, using the syrup cost from the `ICED LATTE CON JARABE` row:

| Size | Syrup cost |
|---|---|
| 12 oz | $8.80 |
| 16 oz | $12.61 |
| 20 oz | $16.13 |

These can be changed in **Catálogo → Modificadores**.

### Items without a cost

Products with no cost (savory food, resale items, some pastries) are **left out of the margin** instead of counting as pure profit. The app always shows what percentage of the day is costed.

Enter the ingredient cost of each one in **Catálogo** and the number updates by itself, including on days already loaded. When a name resembles something in the pastry sheet, the app suggests its cost and applies it with one click.

## When costs change

1. Put the new spreadsheet in the `costos/` folder (it is not uploaded to GitHub).
2. Install the dependencies once, then run the generator:

```bash
pip3 install pandas openpyxl
python3 tools/generar_catalogo.py
```

This rebuilds `data/catalogo.js`. Loaded days and costs entered by hand are not touched.

## When a new product appears in Polotab

If it's a drink that exists in the spreadsheet under another name, add it to the mapping in `motor.js` (look for `const MAPEO`). If it's a new product without a recipe, just enter its cost in **Catálogo**.

## What the app doesn't do yet

- **It doesn't subtract fixed costs from profit.** The daily figure is gross profit: sales minus ingredients. Fixed costs are only used for the break-even point.
- **It doesn't tell cash from card.** It applies the 2.5% commission to everything, like the spreadsheet, because the Polotab report doesn't include the payment method.
- **It doesn't handle waste or spoilage.**
- **Seasonal drinks** (Toffee Latte, Cinnamon Roll Latte, Toasted Marshmallow, Chocolate) are costed in the `bebidas temporada` sheet but aren't read yet.
