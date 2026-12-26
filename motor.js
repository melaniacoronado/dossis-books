/* ═══════════════════════════════════════════════════════════════════
   Dossis Books · costing engine
   CSV parsing, recipe matching, costs, break-even, alerts and trends.
   No DOM and no storage in here, so it can be tested on its own.
   ═══════════════════════════════════════════════════════════════════ */

const CAT = window.CATALOGO;
const MENU = window.MENU;
const IVA = CAT.iva;
const COMISION = CAT.comision;

/* ─────────────────────────── Formatting ─────────────────────────── */

const normalizar = (s) => String(s ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

const pesos = (n, dec = 2) => new Intl.NumberFormat('es-MX', {
  style: 'currency', currency: 'MXN', minimumFractionDigits: dec, maximumFractionDigits: dec,
}).format(n || 0);

const pct = (n, dec = 1) => `${((n || 0) * 100).toFixed(dec)}%`;

const fechaLarga = (iso) => {
  const [a, m, d] = iso.split('-').map(Number);
  const t = new Intl.DateTimeFormat('es-MX', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date(a, m - 1, d));
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const fechaCorta = (iso) => {
  const [a, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' })
    .format(new Date(a, m - 1, d));
};

/* ─────────────────────────── State ─────────────────────────── */

const estado = {
  dias: {},                  // 'YYYY-MM-DD' -> [[ISO date, time, ticket, item, size, mods, menu, qty, total], ...]
  costosManuales: {},        // product key -> ingredient cost
  costosModificadores: {},   // normalized name -> cost
  jarabe: { 12: 8.80, 16: 12.61, 20: 16.13 },
  costosReceta: {},          // recipe name -> ingredient cost corrected by hand (overrides the spreadsheet)
  preciosReceta: {},         // recipe name -> corrected list price (overrides the menu)
  preciosManuales: {},       // product key -> corrected list price
  lecheTabla: {},            // recipe name -> milk picked in the Catálogo table
  ocultos: {},               // key -> true. Products and modifiers removed from the
                             // catalog. They have to be remembered: otherwise seeding
                             // from the spreadsheet would bring them back on every load.
  gastosFijos: null,         // { partidas: [{nombre, monto}], diasAbierto }. null
                             // means "never configured": it is seeded on startup.
  margenObjetivo: 0.25,      // below this, a product raises an alert
  costoLeche: {},            // milk type -> pesos per liter. Empty = the spreadsheet's.
                             // Coconut only exists here: the spreadsheet lacks it.
  mlLeche: {},               // recipe name -> ml of milk corrected by hand
  yaIncluye: {},             // key -> { iva, comision }. Marks costs that were
                             // entered with VAT or commission already inside, so
                             // they aren't added a second time.
  diaActivo: null,
  filtroMenu: 'todos',
  orden: { col: 'utilidad', asc: false },
};

// What gets persisted, besides the days.
const AJUSTES = ['costosManuales', 'costosModificadores', 'jarabe', 'costosReceta',
  'preciosReceta', 'preciosManuales', 'lecheTabla', 'ocultos', 'gastosFijos',
  'margenObjetivo', 'costoLeche', 'mlLeche', 'yaIncluye'];

/* ── Validation ───────────────────────────────────────────────────────
   Backups are files: they can arrive broken or tampered with. Only the
   types the app expects get past here; everything else is dropped.
   ─────────────────────────────────────────────────────────────────── */

const esObjeto = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

const numeroODefecto = (v, defecto) =>
  (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : defecto);

/** Runs each value through `f` and drops the ones that return null. */
const mapear = (o, f) => Object.fromEntries(
  Object.entries(esObjeto(o) ? o : {}).map(([k, v]) => [k, f(v)]).filter(([, v]) => v != null));

const soloNumeros = (o) => mapear(o, (v) => numeroODefecto(v, null));

const LIMPIEZA = {
  costosManuales: soloNumeros, costosModificadores: soloNumeros, jarabe: soloNumeros,
  costosReceta: soloNumeros, preciosReceta: soloNumeros, preciosManuales: soloNumeros,
  costoLeche: soloNumeros, mlLeche: soloNumeros,
  lecheTabla: (o) => mapear(o, (v) => (TIPOS_LECHE.includes(v) ? v : null)),
  ocultos: (o) => mapear(o, (v) => (v ? true : null)),
  yaIncluye: (o) => mapear(o, (v) => (esObjeto(v) ? { iva: !!v.iva, comision: !!v.comision } : null)),
  margenObjetivo: (v) => numeroODefecto(v, 0.25),
  gastosFijos: (g) => ({
    partidas: (Array.isArray(g.partidas) ? g.partidas : []).filter(esObjeto)
      .map((p) => ({ nombre: String(p.nombre ?? ''), monto: numeroODefecto(p.monto, 0) })),
    diasAbierto: numeroODefecto(g.diasAbierto, 25),
  }),
};

/** Only the settings present in `g`, already with the right type. */
function limpiarAjustes(g) {
  const out = {};
  for (const k of AJUSTES) if (g[k] != null) out[k] = LIMPIEZA[k](g[k]);
  return out;
}

function limpiarDias(dias) {
  const out = {};
  for (const [iso, filas] of Object.entries(esObjeto(dias) ? dias : {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !Array.isArray(filas)) continue;
    out[iso] = filas.filter(Array.isArray).map((f) => [
      iso, ...[1, 2, 3, 4, 5, 6].map((i) => String(f[i] ?? '')),
      numeroODefecto(f[7], 0), numeroODefecto(f[8], 0),
      ...f.slice(9, 11).map((v) => String(v ?? '')),
    ]);
  }
  return out;
}

/* ─────────────────────────── CSV parsing ─────────────────────────── */

function leerCSV(texto) {
  const filas = [];
  let campo = '', fila = [], comillas = false;
  const t = texto.replace(/^﻿/, '');

  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (comillas) {
      if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else comillas = false; }
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); campo = ''; fila = [];
    } else campo += c;
  }
  if (campo !== '' || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter((f) => f.some((x) => x.trim() !== ''));
}

const COLUMNAS_POLOTAB = ['Fecha ISO', 'Hora', 'Folio', 'Nombre Item', 'Tamaño', 'Modificadores', 'Menu', 'Cantidad', 'Total'];

function importarPolotab(texto) {
  const filas = leerCSV(texto);
  if (!filas.length) throw new Error('El archivo está vacío.');

  const encabezado = filas[0].map((h) => h.trim());
  const idx = {};
  for (const col of COLUMNAS_POLOTAB) {
    const i = encabezado.indexOf(col);
    if (i === -1) throw new Error(`Al archivo le falta la columna "${col}". ¿Es el reporte de items de Polotab?`);
    idx[col] = i;
  }

  const opcional = (col, f) => {
    const i = encabezado.indexOf(col);
    return i === -1 ? '' : (f[i] || '');
  };

  const porDia = {};
  for (const f of filas.slice(1)) {
    const iso = (f[idx['Fecha ISO']] || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
    (porDia[iso] ||= []).push([
      iso,
      f[idx['Hora']] || '',
      f[idx['Folio']] || '',
      f[idx['Nombre Item']] || '',
      f[idx['Tamaño']] || '',
      f[idx['Modificadores']] || '',
      f[idx['Menu']] || '',
      Number(f[idx['Cantidad']]) || 0,
      Number(f[idx['Total']]) || 0,
      // Optional: the calculation doesn't use them, but they are stored.
      opcional('Nombre Empleado', f),
      opcional('Canal', f),
    ]);
  }
  if (!Object.keys(porDia).length) throw new Error('No encontré ninguna venta con fecha válida.');
  return porDia;
}

/* ─────────────────────────── POS → recipe mapping ─────────────────────────── */

const MAPEO = {
  'CAPPUCCINO': { base: 'CAPPUCCINO' },
  'LATTE': { base: 'LATTE' },
  'ESPRESSO': { base: 'ESPRESSO' },
  'ESPRESSO AMERICANO': { base: 'ESPRESSO AMERICANO' },
  'AMERICANO': { base: 'ESPRESSO AMERICANO' },
  'FLAT WHITE': { base: 'FLAT WHITE' },
  'MOCHA': { base: 'MOCHA' },
  'WHITE MOCHA': { base: 'MOCHA' },
  'MATCHA LATTE': { base: 'MATCHA LATTE' },
  'SWEET MATCHA': { base: 'SWEET MATCHA' },
  'DIRTY MATCHA': { base: 'DIRTY MATCHA' },
  'CHAI LATTE': { base: 'CHAI LATTE' },
  'DOSSIS LATTE': { base: 'DOSSIS LATTE' },
  'COLD BREW': { base: 'COLD BREW' },
  'COLD BREW TONIC': { base: 'COLD BREW TONIC' },
  'ESPRESSO TONIC': { base: 'ESPRESSO TONIC' },
  'ORANGE BREW': { base: 'ORANGE BREW' },
  'BISCOFF CLOUD LATTE': { base: 'BISCOFF CLOUD LATTE' },
  'BANANA CLOUD LATTE': { base: 'BANANA CLOUD LATTE' },
  'STRAWBERRY CLOUD MATCHA': { base: 'STRAWBERRY CLOUD MATCHA' },
  'VANILLA CLOUD MATCHA': { base: 'VANILLA CLOUD MATCHA' },
  'BLUEBERRY CLOUD MATCHA': { base: 'BLUEBERRY CLOUD MATCHA' },
  'PINK LEMONADE FIZZ': { base: 'PINK LEMONADE FIZZ' },
  'LEMONADE FIZZ': { base: 'LEMONADE FIZZ' },
  'STRAWBERRY FIZZ': { base: 'STRAWBERRY SODA' },
  'BLUEBERRY FIZZ': { base: 'BLUEBERRY SODA' },
  'TISANA FRUTAL': { base: 'TISANA FRUTAL' },
  'CACAO PROTEIN SMOOTHIE': { base: 'CACAO PROTEIN SMOOTHIE' },
  'STRAWBERRY COLLAGEN SMOOTHIE': { base: 'STRAWBERRY COLLAGEN SMOOTHIE' },
  // Flavored lattes have no row of their own: base latte plus a syrup shot.
  'VANILLA LATTE': { base: 'LATTE', jarabe: 1 },
  'CARAMEL LATTE': { base: 'LATTE', jarabe: 1 },
  'SALTED CARAMEL LATTE': { base: 'LATTE', jarabe: 1 },
  'HONEY LATTE': { base: 'LATTE', jarabe: 1 },
  'SALTED HONEY LATTE': { base: 'LATTE', jarabe: 1 },
  'CINNAMON LATTE': { base: 'LATTE', jarabe: 1 },
  'LAVENDER LATTE': { base: 'LATTE', jarabe: 1 },
  'PISTACHIO LATTE': { base: 'LATTE', jarabe: 1 },
};

const LECHES = [
  [/LECHE ENTERA/, 'entera'],
  [/LECHE LIGHT|DESLACTOSADA/, 'deslactosada'],
  [/LECHE DE ALMENDRA/, 'almendras'],
  [/LECHE DE AVENA|LECHE AVENA/, 'avena'],
  [/LECHE DE COCO|LECHE COCO/, 'coco'],
];
const TIPOS_LECHE = ['entera', 'deslactosada', 'almendras', 'avena', 'coco'];
const ETIQUETA_LECHE = {
  entera: 'Entera', deslactosada: 'Light', almendras: 'Almendra',
  avena: 'Avena', coco: 'Coco',
};

// Price per liter from the spreadsheet. Its columns are called 'LECHE E',
// 'LECHE AL'… and hold the cost per milliliter. Coconut isn't there.
const PRECIO_LECHE_EXCEL = (() => {
  const col = { 'LECHE E': 'entera', 'LECHE D': 'deslactosada', 'LECHE AL': 'almendras' };
  const out = {};
  for (const [k, v] of Object.entries(CAT.insumos)) {
    const t = col[k.toUpperCase()] || (/^LECHE AVENA/.test(k.toUpperCase()) ? 'avena' : null);
    if (t) out[t] = Math.round(v * 1000 * 100) / 100;
  }
  return out;
})();

/** Cost per liter: the one entered by hand, otherwise the spreadsheet's. */
function precioLitro(tipo) {
  const propio = estado.costoLeche && estado.costoLeche[tipo];
  if (propio > 0) return propio;
  return PRECIO_LECHE_EXCEL[tipo] ?? null;
}

/** Does the cost entered for this key already include VAT or commission? */
function yaIncluyeDe(clave) {
  const v = clave && estado.yaIncluye ? estado.yaIncluye[clave] : null;
  return { iva: !!(v && v.iva), comision: !!(v && v.comision) };
}

/** Toggles one of the two flags and removes the entry if it ends up empty. */
function alternarIncluye(clave, cual) {
  const actual = yaIncluyeDe(clave);
  const nuevo = { ...actual, [cual]: !actual[cual] };
  estado.yaIncluye = { ...estado.yaIncluye };
  if (nuevo.iva || nuevo.comision) estado.yaIncluye[clave] = nuevo;
  else delete estado.yaIncluye[clave];
}

/** Milliliters of milk in a recipe: corrected by hand, otherwise the spreadsheet's. */
function mlDe(receta) {
  const propio = estado.mlLeche && estado.mlLeche[receta.nombre];
  return propio != null ? propio : (receta.mlLeche || 0);
}

/**
 * Cost of each milk for a recipe, prorated by its milliliters.
 *
 * Always recomputed from the ml and the price per liter instead of reading the
 * catalog's values, so a correction shows up everywhere at once. Matches the
 * spreadsheet exactly when nothing has been corrected.
 */
function lechesDe(receta) {
  const ml = mlDe(receta);
  if (!ml) return {};
  const out = {};
  for (const t of TIPOS_LECHE) {
    const litro = precioLitro(t);
    if (litro > 0) out[t] = Math.round(ml * (litro / 1000) * 10000) / 10000;
  }
  return out;
}
// Used for costing when the ticket doesn't say which milk.
const LECHE_PREDETERMINADA = 'entera';

const JARABES = /^(VAINILLA|CARAMELO|CARAMEL|AVELLANA|HAZELNUT|MIEL|HONEY|LAVANDA|PISTACHE|COCONUT|COCO SYRUP|CANELA|CINNAMON|CHOCOLATE|BISCOFF|MOCHA)$/;

const MODIFICADORES_BASE = {
  'COLD FOAM DE VAINILLA': 8.75,
  'COLD FOAM': 8.75,
  'DESCAFEINADO': 0,
  'SHOT EXTRA': 9.24,
};

/** Modifiers that only steer the recipe and have no cost of their own. */
const SIN_COSTO_PROPIO = /^(FRIO|CALIENTE|PARA LLEVAR|AQUI|SIN AZUCAR|SIN HIELO|EXTRA HIELO|POCO HIELO)$/;

function partirModificadores(txt) {
  return String(txt || '').split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = p.match(/\((\d+)\)\s*$/);
    return { texto: p.replace(/\s*\(\d+\)\s*$/, '').trim(), veces: m ? Number(m[1]) : 1 };
  });
}

function tamanoEnOz(tam) {
  const m = String(tam || '').match(/(\d{1,2})/);
  return m ? Number(m[1]) : null;
}

function buscarReceta(base, oz, frio) {
  let c = CAT.recetas.filter((r) => r.base === base && !r.variante);
  if (!c.length) c = CAT.recetas.filter((r) => r.base === base);
  if (!c.length) return null;

  const porTemp = c.filter((r) => r.frio === frio);
  const pool = porTemp.length ? porTemp : c;

  if (oz) {
    const exacta = pool.find((r) => r.oz === oz);
    if (exacta) return { receta: exacta, exacta: true, mismaTemp: porTemp.length > 0 };
    const conOz = pool.filter((r) => r.oz);
    if (conOz.length) {
      const cerca = conOz.reduce((a, b) => (Math.abs(b.oz - oz) < Math.abs(a.oz - oz) ? b : a));
      return { receta: cerca, exacta: false, mismaTemp: porTemp.length > 0 };
    }
  }
  return { receta: pool[0], exacta: !oz, mismaTemp: porTemp.length > 0 };
}

function costoJarabe(oz) {
  return estado.jarabe[oz] ?? estado.jarabe[16];
}

/** Key under which the manual cost of a product without a recipe is stored. */
const claveManual = (nombre, tam) => normalizar(tam ? `${nombre} ${tam}` : nombre);

const PALABRAS_VACIAS = new Set(['DE', 'CON', 'Y', 'O', 'LA', 'EL', 'LOS', 'LAS', 'PZS', 'PZ', 'ML', 'GR']);

/** List price from the menu. `tam` can be '16oz', '16 oz' or empty. */
function precioMenu(nombre, tam) {
  let k = normalizar(nombre);
  k = MENU.alias[k] || k;

  const comida = MENU.alimentos[k];
  if (comida != null) return comida;

  const porTam = MENU.bebidas[k];
  if (!porTam) return null;
  if (porTam.unico != null) return porTam.unico;

  const oz = String(tam ?? '').match(/(\d{1,2})\s*OZ/i) || String(tam ?? '').match(/(\d{1,2})/);
  return oz ? (porTam[oz[1]] ?? null) : null;
}

/** Finds the closest item in the pastry sheet, to suggest its cost. */
function sugerirCosto(nombre) {
  const t = normalizar(nombre).split(' ').filter((p) => p.length > 2 && !PALABRAS_VACIAS.has(p));
  if (!t.length) return null;

  let mejor = null;
  for (const [articulo, d] of Object.entries(CAT.pan)) {
    const u = normalizar(articulo).split(' ').filter((p) => p.length > 2 && !PALABRAS_VACIAS.has(p));
    const comunes = t.filter((p) => u.includes(p)).length;
    if (!comunes) continue;
    const puntaje = (2 * comunes) / (t.length + u.length);
    if (!mejor || puntaje > mejor.puntaje) mejor = { articulo, costo: d.costo, puntaje };
  }
  return mejor && mejor.puntaje >= 0.5 ? mejor : null;
}

/* ─────────────────────────── Costing engine ─────────────────────────── */

function costear(fila) {
  const [, hora, folio, nombre, tam, modsTxt, menu, cantidad, total] = fila;
  const mods = partirModificadores(modsTxt);
  const oz = tamanoEnOz(tam);
  const precioUnitario = cantidad ? total / cantidad : total;

  const linea = {
    hora, folio, nombre, tam, menu, cantidad, venta: total, precioUnitario,
    modificadores: mods.map((m) => m.texto),
    receta: null, insumos: 0, extras: [], notas: [], estado: 'ok', modsFaltantes: [],
  };

  // Hot or cold? The modifier decides; without one, the menu does.
  const nm = mods.map((m) => normalizar(m.texto));
  const frio = nm.some((t) => t === 'FRIO') ? true
    : nm.some((t) => t === 'CALIENTE') ? false
      : /FIZZ|SMOOTHIE|COLD BREW|REFRIGERAD/i.test(menu);

  const regla = MAPEO[normalizar(nombre)];

  if (regla) {
    const hit = buscarReceta(regla.base, oz, frio);
    if (hit) {
      linea.receta = hit.receta.nombre;
      linea.claveCosto = hit.receta.nombre;
      // A cost corrected by hand wins over the spreadsheet's.
      const propio = estado.costosReceta[hit.receta.nombre];
      linea.insumos = propio ?? hit.receta.insumos;
      if (propio != null) {
        linea.corregido = true;
        linea.notas.push(`Insumos corregidos a mano: ${pesos(propio)} en vez de ${pesos(hit.receta.insumos)}`);
      }
      if (!hit.exacta) linea.notas.push(`No hay receta de ${oz} oz; se usó la de ${hit.receta.oz} oz`);
      if (!hit.mismaTemp) linea.notas.push(`No hay versión ${frio ? 'fría' : 'caliente'}; se usó la ${hit.receta.frio ? 'fría' : 'caliente'}`);

      // Milk isn't part of the ingredients: it's added separately, per the ticket.
      const r = hit.receta;
      const leches = lechesDe(r);
      if (Object.keys(leches).length) {
        const hallada = LECHES.find(([re]) => nm.some((t) => re.test(t)));
        let tipo = hallada && hallada[1];

        // Coconut only works once its price per liter has been entered.
        if (tipo === 'coco' && leches.coco == null) {
          linea.notas.push('Falta el precio por litro de la leche de coco; se costeó con leche '
            + LECHE_PREDETERMINADA);
          linea.estado = 'aprox';
          tipo = LECHE_PREDETERMINADA;
        }
        if (!tipo) {
          const otra = mods.find((m) => /LECHE/i.test(m.texto));
          linea.notas.push(otra
            ? `"${otra.texto}" no está en la hoja de costeo; se costeó con leche ${LECHE_PREDETERMINADA}`
            : `El ticket no dice qué leche; se costeó con leche ${LECHE_PREDETERMINADA}`);
          linea.estado = 'aprox';
          tipo = LECHE_PREDETERMINADA;
        }
        const costo = leches[tipo];
        linea.insumos += costo;
        linea.extras.push({ nombre: `Leche ${ETIQUETA_LECHE[tipo].toLowerCase()}`, costo });
      }

      if (regla.jarabe) {
        const c = costoJarabe(oz) * regla.jarabe;
        linea.insumos += c;
        linea.extras.push({ nombre: 'Jarabe de sabor', costo: c });
      }
    }
  }

  // Product without a recipe: cost entered by hand.
  if (linea.receta === null) {
    const k = claveManual(nombre, tam);
    const conTam = k in estado.costosManuales;
    const manual = estado.costosManuales[k] ?? estado.costosManuales[normalizar(nombre)];
    if (manual != null) {
      linea.insumos = manual;
      linea.claveCosto = conTam ? k : normalizar(nombre);
      linea.receta = 'Costo capturado a mano';
    } else {
      linea.estado = 'sin-costo';
      linea.claveFaltante = k;
    }
  }

  // Modifiers that add cost (milk and temperature were already resolved).
  for (const m of mods) {
    const t = normalizar(m.texto);
    if (SIN_COSTO_PROPIO.test(t) || LECHES.some(([re]) => re.test(t))) continue;

    if (JARABES.test(t)) {
      const c = costoJarabe(oz) * m.veces;
      linea.insumos += c;
      linea.extras.push({ nombre: m.texto, costo: c });
      continue;
    }
    const c = estado.costosModificadores[t];
    if (c == null) {
      linea.notas.push(`El modificador "${m.texto}" no tiene costo definido`);
      if (linea.estado === 'ok') linea.estado = 'aprox';
      linea.modsFaltantes.push(t);
    } else if (c) {
      linea.insumos += c * m.veces;
      linea.extras.push({ nombre: m.texto, costo: c * m.veces });
    }
  }

  if (linea.estado === 'sin-costo') {
    linea.costo = 0; linea.utilidad = 0; linea.margen = null;
  } else {
    // Same as the spreadsheet: commission joins the gross cost, then VAT on it all.
    // Unless the entered cost is flagged as already including them.
    const inc = yaIncluyeDe(linea.claveCosto);
    linea.yaIncluye = inc;

    const insumosFinal = inc.iva ? linea.insumos : linea.insumos * (1 + IVA);
    // If commission was already in the cost, it isn't added again. If not, it is
    // added with its own VAT, which applies even when the ingredients included VAT.
    const comisionUnitaria = inc.comision ? 0 : precioUnitario * COMISION;
    linea.comision = comisionUnitaria * cantidad;

    linea.costo = (insumosFinal + comisionUnitaria * (1 + IVA)) * cantidad;
    linea.utilidad = linea.venta - linea.costo;
    linea.margen = linea.venta ? linea.utilidad / linea.venta : null;
  }
  return linea;
}

/* ─────────────────────────── Break-even point ─────────────────────────── */

const gastos = () => estado.gastosFijos || { partidas: [], diasAbierto: 25 };

const totalGastosFijos = () =>
  gastos().partidas.reduce((s, p) => s + (Number(p.monto) || 0), 0);

/**
 * How much has to be sold to cover the fixed costs.
 *
 * Uses the REAL measured margin, not an assumed one: if it drops, the target rises.
 * That margin comes from costed sales, so when much of the day is still uncosted
 * the number is less reliable. That's why coverage is returned too.
 */
function puntoEquilibrio() {
  const fijos = totalGastosFijos();
  const dias = Number(gastos().diasAbierto) || 0;

  let venta = 0, costeada = 0, utilidad = 0;
  for (const iso of Object.keys(estado.dias)) {
    const a = analizar(iso);
    venta += a.venta; costeada += a.ventaCosteada; utilidad += a.utilidad;
  }
  const margen = costeada ? utilidad / costeada : 0;

  return {
    fijos, dias, margen,
    cobertura: venta ? costeada / venta : 0,
    diasMedidos: Object.keys(estado.dias).length,
    listo: fijos > 0 && dias > 0 && margen > 0,
    mensual: margen > 0 ? fijos / margen : null,
    diario: margen > 0 && dias > 0 ? fijos / margen / dias : null,
  };
}

/* ─────────────────────────── Aggregation ─────────────────────────── */

function analizar(iso) {
  const lineas = (estado.dias[iso] || []).map(costear);
  const costeadas = lineas.filter((l) => l.estado !== 'sin-costo');

  const venta = lineas.reduce((s, l) => s + l.venta, 0);
  const ventaCosteada = costeadas.reduce((s, l) => s + l.venta, 0);
  const costo = costeadas.reduce((s, l) => s + l.costo, 0);
  const utilidad = ventaCosteada - costo;

  const agrupar = (clave, etiqueta) => {
    const m = new Map();
    for (const l of lineas) {
      const k = clave(l);
      if (k == null) continue;
      const e = m.get(k) || { clave: k, etiqueta: etiqueta ? etiqueta(l) : k, cantidad: 0, venta: 0, costo: 0, utilidad: 0, sinCosto: 0 };
      e.cantidad += l.cantidad; e.venta += l.venta;
      if (l.estado === 'sin-costo') e.sinCosto += l.venta;
      else { e.costo += l.costo; e.utilidad += l.utilidad; }
      m.set(k, e);
    }
    return [...m.values()].map((e) => ({ ...e, margen: e.venta - e.sinCosto ? e.utilidad / (e.venta - e.sinCosto) : null }));
  };

  const pendientes = new Map();
  for (const l of lineas) {
    if (l.estado !== 'sin-costo') continue;
    const e = pendientes.get(l.claveFaltante) || { clave: l.claveFaltante, nombre: l.nombre, tam: l.tam, menu: l.menu, cantidad: 0, venta: 0, precio: l.precioUnitario };
    e.cantidad += l.cantidad; e.venta += l.venta;
    pendientes.set(l.claveFaltante, e);
  }

  const modsFaltantes = new Set();
  for (const l of lineas) l.modsFaltantes.forEach((m) => modsFaltantes.add(m));

  const porHora = new Map();
  for (const l of lineas) {
    const h = (l.hora.match(/^(\d{1,2}):/) || [])[1];
    if (!h) continue;
    const pm = /p\.?\s?m/i.test(l.hora);
    let hh = Number(h) % 12; if (pm) hh += 12;
    const e = porHora.get(hh) || { hora: hh, venta: 0, utilidad: 0 };
    e.venta += l.venta; e.utilidad += l.estado === 'sin-costo' ? 0 : l.utilidad;
    porHora.set(hh, e);
  }

  return {
    iso, lineas, venta, ventaCosteada, costo, utilidad,
    margen: ventaCosteada ? utilidad / ventaCosteada : 0,
    cobertura: venta ? ventaCosteada / venta : 0,
    tickets: new Set(lineas.map((l) => l.folio)).size,
    piezas: lineas.reduce((s, l) => s + l.cantidad, 0),
    porMenu: agrupar((l) => l.menu || 'Sin categoría'),
    porProducto: agrupar((l) => `${l.nombre}${l.tam ? ` · ${l.tam}` : ''}`),
    porHora: [...porHora.values()].sort((a, b) => a.hora - b.hora),
    pendientes: [...pendientes.values()].sort((a, b) => b.venta - a.venta),
    modsFaltantes: [...modsFaltantes],
  };
}

/* ─────────────────────────── Signals: alerts and trends ─────────────────────────── */

/** Every loaded day, oldest to newest, already analyzed. */
const diasAnalizados = () => Object.keys(estado.dias).sort().map(analizar);

/**
 * Things that deserve attention, sorted by the money at stake.
 *
 * Each alert carries the amount it represents so they can be prioritized: a
 * pastry at 15% that sells once a month isn't the same as a day left uncosted.
 */
function alertas() {
  const dias = diasAnalizados();
  const out = [];
  if (!dias.length) return out;

  const objetivo = estado.margenObjetivo ?? 0.25;
  const pe = puntoEquilibrio();

  // ── Days that didn't cover the fixed costs
  if (pe.listo) {
    const cortos = dias.filter((d) => d.venta < pe.diario);
    if (cortos.length) {
      const falta = cortos.reduce((s, d) => s + (pe.diario - d.venta), 0);
      out.push({
        nivel: 'alto', tipo: 'equilibrio',
        titulo: dias.length === 1
          ? 'El día cargado no cubrió los gastos fijos'
          : cortos.length === dias.length
            ? `Ninguno de tus ${dias.length} días cubrió los gastos fijos`
            : `${cortos.length} de ${dias.length} días no cubrieron gastos fijos`,
        detalle: `Necesitas ${pesos(pe.diario, 0)} de venta al día. Sumando esos días te faltaron ${pesos(falta, 0)}.`,
        monto: falta, ir: 'gastos',
      });
    }
  }

  // ── Uncosted sales: not a loss, just an unknown
  const sinCostear = dias.reduce((s, d) => s + (d.venta - d.ventaCosteada), 0);
  if (sinCostear > 0) {
    const prods = new Map();
    for (const d of dias) for (const p of d.pendientes) {
      prods.set(p.clave, (prods.get(p.clave) || 0) + p.venta);
    }
    out.push({
      nivel: sinCostear / dias.reduce((s, d) => s + d.venta, 0) > 0.15 ? 'alto' : 'medio',
      tipo: 'sin-costo',
      titulo: `${prods.size} producto${prods.size > 1 ? 's' : ''} sin costo, ${pesos(sinCostear, 0)} de venta`,
      detalle: 'Quedan fuera del margen, así que tu utilidad real puede ser distinta a la que ves.',
      monto: sinCostear, ir: 'catalogo',
    });
  }

  // ── Products below the target margin
  const porProducto = new Map();
  for (const d of dias) {
    for (const l of d.lineas) {
      if (l.estado === 'sin-costo' || !l.venta) continue;
      const k = `${l.nombre}${l.tam ? ` · ${l.tam}` : ''}`;
      const e = porProducto.get(k) || { nombre: k, venta: 0, utilidad: 0, piezas: 0, dias: new Set() };
      e.venta += l.venta; e.utilidad += l.utilidad; e.piezas += l.cantidad; e.dias.add(d.iso);
      porProducto.set(k, e);
    }
  }
  const bajos = [...porProducto.values()]
    .map((p) => ({ ...p, margen: p.utilidad / p.venta }))
    .filter((p) => p.margen < objetivo)
    .sort((a, b) => b.venta - a.venta);
  if (bajos.length) {
    const venta = bajos.reduce((s, p) => s + p.venta, 0);
    out.push({
      nivel: 'medio', tipo: 'margen-bajo',
      titulo: `${bajos.length} producto${bajos.length > 1 ? 's' : ''} debajo del ${pct(objetivo, 0)} de margen`,
      detalle: bajos.slice(0, 4).map((p) => `${p.nombre} (${pct(p.margen, 0)})`).join(' · ')
        + (bajos.length > 4 ? ` y ${bajos.length - 4} más` : ''),
      monto: venta, ir: 'productos',
    });
  }

  // ── Giveaways and zero-price sales
  const gratis = [];
  for (const d of dias) for (const l of d.lineas) {
    if (l.venta === 0 && l.cantidad > 0) gratis.push({ ...l, iso: d.iso });
  }
  if (gratis.length) {
    const costo = gratis.reduce((s, l) => s + (l.estado === 'sin-costo' ? 0 : l.costo), 0);
    out.push({
      nivel: 'medio', tipo: 'cortesias',
      titulo: `${gratis.length} venta${gratis.length > 1 ? 's' : ''} cobrada${gratis.length > 1 ? 's' : ''} en $0`,
      detalle: gratis.slice(0, 3).map((l) =>
        `${fechaCorta(l.iso)}: ${l.nombre}${l.tam ? ` ${l.tam}` : ''} · folio ${l.folio}${l.empleado ? ` · ${l.empleado}` : ''}`).join(' · ')
        + (gratis.length > 3 ? ` y ${gratis.length - 3} más` : '')
        + (costo ? `. Te costaron ${pesos(costo, 0)} de insumos.` : ''),
      monto: costo, ir: 'productos',
    });
  }

  // ── Modifiers with no cost defined
  const mods = new Set();
  for (const d of dias) d.modsFaltantes.forEach((m) => mods.add(m));
  if (mods.size) {
    out.push({
      nivel: 'bajo', tipo: 'modificadores',
      titulo: `${mods.size} modificador${mods.size > 1 ? 'es' : ''} sin costo`,
      detalle: [...mods].map((m) => m.toLowerCase()).join(', ') + '. No suman al costo, así que el margen sale inflado.',
      monto: 0, ir: 'catalogo',
    });
  }

  // ── Charged price doesn't match the list price
  const desfases = new Map();
  for (const d of dias) {
    for (const l of d.lineas) {
      const lista = precioMenu(l.nombre, l.tam);
      if (lista == null || !l.precioUnitario) continue;
      // Modifiers legitimately raise the price, so only charges BELOW it are checked.
      if (l.precioUnitario >= lista - 0.5) continue;
      const k = `${l.nombre}${l.tam ? ` · ${l.tam}` : ''}`;
      const e = desfases.get(k) || { nombre: k, lista, cobrado: l.precioUnitario, veces: 0, perdido: 0 };
      e.veces += l.cantidad; e.perdido += (lista - l.precioUnitario) * l.cantidad;
      e.cobrado = Math.min(e.cobrado, l.precioUnitario);
      desfases.set(k, e);
    }
  }
  if (desfases.size) {
    const lista = [...desfases.values()].sort((a, b) => b.perdido - a.perdido);
    const total = lista.reduce((s, p) => s + p.perdido, 0);
    out.push({
      nivel: 'medio', tipo: 'precios',
      titulo: `${lista.length} producto${lista.length > 1 ? 's se cobraron' : ' se cobró'} abajo del precio de lista`,
      detalle: lista.slice(0, 3).map((p) =>
        `${p.nombre}: ${pesos(p.cobrado, 0)} en vez de ${pesos(p.lista, 0)}`).join(' · ')
        + (lista.length > 3 ? ` y ${lista.length - 3} más` : '')
        + `. Son ${pesos(total, 0)} de diferencia — descuentos, o la caja no está al día con el menú.`,
      monto: total, ir: 'catalogo',
    });
  }

  // ── Products whose margin keeps falling (needs at least 2 days)
  if (dias.length >= 2) {
    const mitad = Math.floor(dias.length / 2);
    const margenEn = (subset) => {
      const m = new Map();
      for (const d of subset) for (const l of d.lineas) {
        if (l.estado === 'sin-costo' || !l.venta) continue;
        const k = `${l.nombre}${l.tam ? ` · ${l.tam}` : ''}`;
        const e = m.get(k) || { venta: 0, utilidad: 0 };
        e.venta += l.venta; e.utilidad += l.utilidad;
        m.set(k, e);
      }
      return m;
    };
    const antes = margenEn(dias.slice(0, mitad));
    const ahora = margenEn(dias.slice(mitad));
    const caidas = [];
    for (const [k, b] of ahora) {
      const a = antes.get(k);
      if (!a || a.venta < 100 || b.venta < 100) continue;
      const ma = a.utilidad / a.venta, mb = b.utilidad / b.venta;
      if (ma - mb >= 0.05) caidas.push({ nombre: k, de: ma, a: mb, venta: b.venta });
    }
    if (caidas.length) {
      caidas.sort((x, y) => (y.de - y.a) - (x.de - x.a));
      out.push({
        nivel: 'medio', tipo: 'caida',
        titulo: `${caidas.length} producto${caidas.length > 1 ? 's' : ''} perdiendo margen`,
        detalle: caidas.slice(0, 3).map((c) =>
          `${c.nombre}: de ${pct(c.de, 0)} a ${pct(c.a, 0)}`).join(' · '),
        monto: caidas.reduce((s, c) => s + c.venta * (c.de - c.a), 0), ir: 'productos',
      });
    }
  }

  const orden = { alto: 0, medio: 1, bajo: 2 };
  return out.sort((a, b) => orden[a.nivel] - orden[b.nivel] || b.monto - a.monto);
}

/** Compares the first half of the loaded days with the second. */
function tendencias() {
  const dias = diasAnalizados();
  if (dias.length < 2) return { suficiente: false, dias: dias.length };

  const pe = puntoEquilibrio();
  const resumen = dias.map((d) => ({
    iso: d.iso, venta: d.venta, utilidad: d.utilidad, margen: d.margen,
    cubrio: pe.listo ? d.venta >= pe.diario : null,
  }));

  const mitad = Math.floor(dias.length / 2);
  const bloque = (sub) => {
    const venta = sub.reduce((s, d) => s + d.venta, 0);
    const costeada = sub.reduce((s, d) => s + d.ventaCosteada, 0);
    const utilidad = sub.reduce((s, d) => s + d.utilidad, 0);
    return {
      dias: sub.length, venta, utilidad,
      ventaDia: venta / sub.length,
      margen: costeada ? utilidad / costeada : 0,
    };
  };
  const antes = bloque(dias.slice(0, mitad));
  const ahora = bloque(dias.slice(mitad));

  // Products that moved the most between the two halves
  const acum = (sub) => {
    const m = new Map();
    for (const d of sub) for (const l of d.lineas) {
      const k = `${l.nombre}${l.tam ? ` · ${l.tam}` : ''}`;
      m.set(k, (m.get(k) || 0) + l.venta);
    }
    return m;
  };
  const va = acum(dias.slice(0, mitad)), vb = acum(dias.slice(mitad));
  const nDias = { a: mitad, b: dias.length - mitad };
  const movimiento = [];
  for (const k of new Set([...va.keys(), ...vb.keys()])) {
    const a = (va.get(k) || 0) / nDias.a, b = (vb.get(k) || 0) / nDias.b;
    if (a + b < 50) continue;
    movimiento.push({ nombre: k, antes: a, ahora: b, cambio: b - a });
  }
  movimiento.sort((x, y) => y.cambio - x.cambio);

  // How each day of the week performs
  const SEM = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const semana = new Map();
  for (const d of dias) {
    const dow = new Date(`${d.iso}T12:00:00`).getDay();
    const e = semana.get(dow) || { dow, nombre: SEM[dow], venta: 0, dias: 0 };
    e.venta += d.venta; e.dias += 1;
    semana.set(dow, e);
  }

  return {
    suficiente: true, dias: dias.length, resumen, antes, ahora, pe,
    suben: movimiento.filter((m) => m.cambio > 0).slice(0, 5),
    bajan: movimiento.filter((m) => m.cambio < 0).reverse().slice(0, 5),
    semana: [...semana.values()].map((e) => ({ ...e, promedio: e.venta / e.dias }))
      .sort((a, b) => b.promedio - a.promedio),
  };
}

/* ─────────────────────────── Seeding ─────────────────────────── */

function sembrarBase() {
  // Pastries are already costed in the spreadsheet: seed the missing ones.
  // Anything removed from the catalog is respected and doesn't come back.
  for (const [nombre, d] of Object.entries(CAT.pan)) {
    const k = normalizar(nombre);
    if (!(k in estado.costosManuales) && !estado.ocultos[k]) estado.costosManuales[k] = d.costo;
  }
  for (const [k, v] of Object.entries(MODIFICADORES_BASE)) {
    if (!(k in estado.costosModificadores) && !estado.ocultos[k]) estado.costosModificadores[k] = v;
  }
}
