# Dossis Books

App para saber cuánto ganaste cada día. Cruza el reporte de ventas de Polotab
contra tu hoja de costeo y el menú vigente.

## Cómo usarla

1. Abre la app.
2. Arrastra el `items_sales.csv` que baja Polotab, o usa **Cargar venta del día**.
3. Listo.

**Respalda de vez en cuando** desde el menú `···` → *Exportar respaldo*. Eso baja un
archivo `.json` con todos tus días y costos capturados, que puedes volver a cargar
con *Importar respaldo*.

## Dónde se guardan los datos

Si `data/config.js` tiene las credenciales de Supabase, todo vive en la nube y
puedes entrar desde cualquier aparato. Si no las tiene, la app funciona igual pero
guarda solo en ese navegador.

### Publicar la app

Ver [`supabase/esquema.sql`](../supabase/esquema.sql) para las tablas.

1. **Supabase** → crea un proyecto → SQL Editor → pega y corre `supabase/esquema.sql`
2. Authentication → Users → **Add user**, para crear tu cuenta
3. Authentication → apaga los registros públicos. Importa: las políticas dejan pasar
   a cualquiera que tenga cuenta
4. Settings → API → copia **Project URL** y **anon public** a `data/config.js`
   *(la `service_role key` nunca va aquí)*
5. **Vercel** → Import Git Repository → framework **Other** → Deploy

La página y `data/catalogo.js` (con los costos por receta) son públicos. Las ventas y
los gastos no: esos viven en Supabase y piden iniciar sesión.

La primera vez que abras la app ya conectada, sube sola a la nube lo que tenías
guardado en el navegador.

## Las seis pantallas

| Pantalla | Para qué |
|---|---|
| **Hoy** | Utilidad del día, dónde se gana, y a qué hora |
| **Productos** | Detalle producto por producto, ordenable y filtrable |
| **Catálogo** | Lo que falta costear y los costos que capturas a mano |
| **Histórico** | Todos los días cargados, para comparar |
| **Alertas** | Qué revisar, ordenado por dinero en juego, y tendencias |
| **Gastos** | Gastos fijos del mes y cuánto hay que vender al día |

## Cómo se calcula el costo

Igual que tu Excel:

```
costo = (insumos + precio de venta × 2.5% de comisión) × 1.16 de IVA
utilidad = precio de venta − costo
```

### Si el costo que capturaste ya trae IVA o comisión

La fórmula de arriba asume que **insumos va en neto**. Cuando el número que
capturas ya los trae adentro —por ejemplo la factura de un proveedor, que llega
con IVA— la app se los sumaría otra vez.

Para eso está **El costo ya trae · IVA · comisión**, en cada ficha de Catálogo y
en la tabla de recetas. Prendes lo que corresponda y deja de sumarse:

| Marcas | Brownie de $17, se vende a $39 |
|---|---:|
| ninguna | $20.85 |
| IVA | $18.13 |
| IVA y comisión | $17.00 |

Con IVA prendido, la comisión **sí** sigue llevando el suyo — es un cargo aparte
que el banco te cobra con impuesto.

La venta siempre sale del `Total` de Polotab, que ya trae los cargos de los
modificadores. El costo lo arma la app.

### La leche

Tu hoja de costeo calcula el `COSTO BRUTO` de casi toda bebida **asumiendo leche de
avena**, la más cara. La app corrige eso: toma la leche que realmente pidió el
cliente y sustituye el costo. Por eso los márgenes aquí salen más altos que en el
Excel — y son los reales.

El 31 de julio esa corrección valía **$110** de utilidad en un solo día.

La app reconoce cinco leches: entera, deslactosada (light), almendras, avena y coco.

Todas se manejan igual: en **Catálogo → Precio de las leches** capturas lo que te
cuesta el litro, y la app lo reparte por mililitro según el tamaño de cada bebida.
Cambiar un precio ahí actualiza las 107 recetas de golpe.

**Los mililitros salen de tu Excel** — la columna `LECHE` de `Costeo de Bebidas`, que
está justo a la izquierda de los cuatro costos. Los puedes corregir uno por uno en la
columna *Leche ml* de la tabla de recetas; si le pones ml a una bebida que hoy no
lleva leche, empieza a llevarla.

Las primeras cuatro traen de fábrica el precio de tu Excel (aparece en gris);
escribe encima para usar el tuyo, y vacía el campo para volver al original.
**La de coco no viene en el Excel**, así que mientras no la captures no aparece como
opción y las bebidas que la pidan se costean con la leche base, marcadas como
aproximadas.

### Los lattes de sabor

Vanilla, Caramel, Salted Caramel, Honey, Salted Honey y Cinnamon Latte no tienen fila
propia en el Excel. La app los arma como **latte base + un shot de jarabe**, con el
costo de jarabe que sale de tu fila `ICED LATTE CON JARABE`:

| Tamaño | Costo del jarabe |
|---|---|
| 12 oz | $8.80 |
| 16 oz | $12.61 |
| 20 oz | $16.13 |

Los puedes cambiar en **Catálogo → Modificadores**.

### Lo que falta costear

Los productos sin costo (alimentos salados, reventa, algunos panes) **quedan fuera
del margen** en vez de contarse como ganancia pura. Por eso la app te dice siempre
qué porcentaje del día está costeado.

Ve a **Catálogo**, captura el costo de insumos de cada uno, y el número se recalcula
solo — también en los días que ya cargaste.

Cuando el nombre se parece a algo de tu hoja de pan dulce, la app te lo propone y lo
aplicas con un clic.

## Cuando cambien tus costos

Cuando actualices el Excel de costeo:

1. Deja el archivo nuevo en la carpeta `costos/` (no se sube a GitHub).
2. Corre:

```bash
python3 tools/generar_catalogo.py
```

Eso regenera `data/catalogo.js` con las recetas nuevas. Tus días cargados y los
costos que capturaste a mano no se tocan.

Necesitas `pandas` y `openpyxl`:

```bash
pip3 install pandas openpyxl
```

## Si sale un producto nuevo en Polotab

Si es una bebida que sí está en tu Excel pero con otro nombre, hay que agregarla al
mapeo en `app.js` (busca `const MAPEO`). Si es un producto nuevo sin receta,
simplemente captúralo en **Catálogo** y ya.

## Lo que esta app todavía no hace

- **No resta los gastos fijos de la utilidad.** La cifra del día es utilidad bruta:
  venta menos insumos. Los gastos fijos solo se usan para el punto de equilibrio.
- **No distingue efectivo de tarjeta.** Cobra 2.5% de comisión a todo, igual que tu
  Excel, porque el reporte de Polotab no trae la forma de pago.
- **No maneja merma ni desperdicio.**
- **Las bebidas de temporada** (Toffee Latte, Cinnamon Roll Latte, Toasted
  Marshmallow, Chocolate) están costeadas en la hoja `bebidas temporada` pero
  todavía no se leen. Si las vuelves a vender, avísame.
