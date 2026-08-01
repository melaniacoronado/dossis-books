# Dossis · Margen diario

App local para saber cuánto ganaste cada día. Cruza el reporte de ventas de Polotab
contra tu hoja de costeo.

## Cómo usarla

1. Abre `index.html` (doble clic).
2. Arrastra el `items_sales.csv` que baja Polotab, o usa **Cargar venta del día**.
3. Listo.

Todo se guarda en tu navegador, en esta computadora. Nada se sube a internet.
Usa siempre el mismo navegador o perderás el historial.

**Respalda de vez en cuando** desde el menú `···` → *Exportar respaldo*. Eso baja un
archivo `.json` con todos tus días y costos capturados, que puedes volver a cargar
con *Importar respaldo*.

## Las cuatro pantallas

| Pantalla | Para qué |
|---|---|
| **Hoy** | Utilidad del día, dónde se gana, y a qué hora |
| **Productos** | Detalle producto por producto, ordenable y filtrable |
| **Catálogo** | Lo que falta costear y los costos que capturas a mano |
| **Histórico** | Todos los días cargados, para comparar |

## Cómo se calcula el costo

Igual que tu Excel:

```
costo = (insumos + precio de venta × 2.5% de comisión) × 1.16 de IVA
utilidad = precio de venta − costo
```

La venta siempre sale del `Total` de Polotab, que ya trae los cargos de los
modificadores. El costo lo arma la app.

### La leche

Tu hoja de costeo calcula el `COSTO BRUTO` de casi toda bebida **asumiendo leche de
avena**, la más cara. La app corrige eso: toma la leche que realmente pidió el
cliente y sustituye el costo. Por eso los márgenes aquí salen más altos que en el
Excel — y son los reales.

El 31 de julio esa corrección valía **$110** de utilidad en un solo día.

Las leches que la app reconoce son las cuatro de tu Excel: entera, deslactosada
(light), almendras y avena. **Leche de coco no existe en la hoja de costeo**: cuando
alguien la pide, la app cobra la leche base y te lo avisa.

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

1. Deja el archivo nuevo en la carpeta `costos/`.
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

- **No resta gastos fijos.** Te da utilidad bruta: venta menos insumos. Renta,
  nómina y demás no entran todavía.
- **No distingue efectivo de tarjeta.** Cobra 2.5% de comisión a todo, igual que tu
  Excel, porque el reporte de Polotab no trae la forma de pago.
- **No maneja merma ni desperdicio.**
- **Las bebidas de temporada** (Toffee Latte, Cinnamon Roll Latte, Toasted
  Marshmallow, Chocolate) están costeadas en la hoja `bebidas temporada` pero
  todavía no se leen. Si las vuelves a vender, avísame.
