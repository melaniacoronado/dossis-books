/* ═══════════════════════════════════════════════════════════════════
   Dossis Books · margen diario
   Cruza el reporte de ventas de Polotab contra la hoja de costeo.
   ═══════════════════════════════════════════════════════════════════ */

const CAT = window.CATALOGO;
const MENU = window.MENU;
const IVA = CAT.iva;
const COMISION = CAT.comision;

/* ─────────────────────────── Utilidades ─────────────────────────── */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const normalizar = (s) => String(s ?? '')
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Texto que viene de archivos o de la base, listo para meterse en innerHTML. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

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

function brindis(texto) {
  const el = $('#brindis');
  el.textContent = texto;
  el.hidden = false;
  clearTimeout(brindis._t);
  brindis._t = setTimeout(() => { el.hidden = true; }, 2800);
}

/* ─────────────────────────── Persistencia ─────────────────────────── */

const LLAVE = 'dossis.margen.v1';

const estado = {
  dias: {},                  // 'AAAA-MM-DD' -> [[fechaISO, hora, folio, item, tam, mods, menu, cant, total], ...]
  costosManuales: {},        // clave de producto -> costo de insumos
  costosModificadores: {},   // nombre normalizado -> costo
  jarabe: { 12: 8.80, 16: 12.61, 20: 16.13 },
  costosReceta: {},          // nombre de receta -> insumos corregidos a mano (pisa al Excel)
  preciosReceta: {},         // nombre de receta -> precio de lista corregido (pisa al menú)
  preciosManuales: {},       // clave de producto -> precio de lista corregido
  lecheTabla: {},            // nombre de receta -> leche elegida en la tabla de Catálogo
  ocultos: {},               // clave -> true. Productos y modificadores que borraste
                             // del catálogo. Hace falta recordarlos: si no, el
                             // sembrado del Excel los volvería a meter en cada carga.
  gastosFijos: null,         // { partidas: [{nombre, monto}], diasAbierto }. En null
                             // significa "nunca configurado": se siembra al arrancar.
  margenObjetivo: 0.25,      // debajo de esto, un producto sale como alerta
  costoLeche: {},            // tipo de leche -> pesos por litro. Vacío = el del Excel.
                             // La de coco solo existe aquí: el Excel no la tiene.
  mlLeche: {},               // nombre de receta -> ml de leche corregidos a mano
  yaIncluye: {},             // clave -> { iva, comision }. Marca los costos que
                             // capturaste ya con IVA o comisión adentro, para no
                             // volvérselos a sumar.
  diaActivo: null,
  filtroMenu: 'todos',
  orden: { col: 'utilidad', asc: false },
};

// Lo que se persiste, además de los días.
const AJUSTES = ['costosManuales', 'costosModificadores', 'jarabe', 'costosReceta',
  'preciosReceta', 'preciosManuales', 'lecheTabla', 'ocultos', 'gastosFijos',
  'margenObjetivo', 'costoLeche', 'mlLeche', 'yaIncluye'];

// Punto de partida cuando nunca has configurado tus gastos. Van en cero para
// que sean un formulario a llenar, no una cifra inventada.
const GASTOS_INICIALES = {
  partidas: [
    { nombre: 'Renta', monto: 0 },
    { nombre: 'Nómina', monto: 0 },
    { nombre: 'Luz', monto: 0 },
    { nombre: 'Agua', monto: 0 },
    { nombre: 'Internet y teléfono', monto: 0 },
    { nombre: 'Contador', monto: 0 },
  ],
  diasAbierto: 25,
};

// Cliente de Supabase, para el login. Lo llena almacenSupabase().
let SB = null;

/* ── Almacén ──────────────────────────────────────────────────────────
   Dos implementaciones con la misma interfaz. Si hay credenciales de
   Supabase se usa la nube; si no, el navegador. Así la app sigue
   funcionando aunque la base no esté configurada o no responda.
   ─────────────────────────────────────────────────────────────────── */

function almacenNavegador() {
  const leerCrudo = () => {
    try { return JSON.parse(localStorage.getItem(LLAVE) || '{}'); } catch (e) { return {}; }
  };
  const escribir = (g) => localStorage.setItem(LLAVE, JSON.stringify(g));

  return {
    nube: false,
    async leerTodo() {
      const g = leerCrudo();
      return { dias: g.dias || {}, ajustes: g };
    },
    async guardarAjustes(parcial) {
      escribir({ ...leerCrudo(), ...parcial });
    },
    async reemplazarDias(porDia) {
      const g = leerCrudo();
      escribir({ ...g, dias: { ...(g.dias || {}), ...porDia } });
    },
    async borrarDia(iso) {
      const g = leerCrudo();
      if (g.dias) delete g.dias[iso];
      escribir(g);
    },
    async borrarTodo() { localStorage.removeItem(LLAVE); },
  };
}

function almacenSupabase(cfg) {
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey);
  const perfil = cfg.perfil || 'dossis';
  const revisar = ({ error }) => { if (error) throw new Error(error.message); };
  SB = sb;

  // Una línea de venta en la base -> los 9 campos que usa la app.
  const aFila = (v) => [v.fecha, v.hora || '', v.folio || '', v.item || '',
    v.tamano || '', v.modificadores || '', v.menu || '', Number(v.cantidad) || 0, Number(v.total) || 0];

  return {
    nube: true,
    async leerTodo() {
      // Supabase entrega máximo 1000 filas por consulta y no avisa si faltaron,
      // así que las ventas se piden por páginas hasta que una llegue vacía.
      const leerVentas = async () => {
        const data = [];
        for (;;) {
          const r = await sb.from('ventas').select('*').eq('perfil', perfil)
            .order('fecha').order('id').range(data.length, data.length + 999);
          if (r.error) return r;
          if (!r.data.length) return { data, error: null };
          data.push(...r.data);
        }
      };
      const [ventas, ajustes] = await Promise.all([
        leerVentas(),
        sb.from('configuracion').select('clave, valor').eq('perfil', perfil),
      ]);
      revisar(ventas); revisar(ajustes);

      const dias = {};
      for (const v of ventas.data) (dias[v.fecha] ||= []).push(aFila(v));
      const g = {};
      for (const { clave, valor } of ajustes.data) g[clave] = valor;
      return { dias, ajustes: g, vacia: !ventas.data.length && !ajustes.data.length };
    },

    async guardarAjustes(parcial) {
      const filas = Object.entries(parcial)
        .map(([clave, valor]) => ({ perfil, clave, valor, actualizado_en: new Date().toISOString() }));
      if (filas.length) revisar(await sb.from('configuracion').upsert(filas, { onConflict: 'perfil,clave' }));
    },

    // Subir un CSV reemplaza esos días completos: volver a subirlo no duplica.
    async reemplazarDias(porDia) {
      const fechas = Object.keys(porDia);
      if (!fechas.length) return;
      revisar(await sb.from('ventas').delete().eq('perfil', perfil).in('fecha', fechas));

      const filas = [];
      for (const [fecha, lineas] of Object.entries(porDia)) {
        for (const l of lineas) {
          filas.push({
            perfil, fecha, hora: l[1], folio: l[2], item: l[3], tamano: l[4],
            modificadores: l[5], menu: l[6], cantidad: l[7], total: l[8],
            empleado: l[9] || null, canal: l[10] || null,
          });
        }
      }
      // Supabase se atraganta con lotes muy grandes; van de 500 en 500.
      for (let i = 0; i < filas.length; i += 500) {
        revisar(await sb.from('ventas').insert(filas.slice(i, i + 500)));
      }
    },

    async borrarDia(iso) {
      revisar(await sb.from('ventas').delete().eq('perfil', perfil).eq('fecha', iso));
    },

    async borrarTodo() {
      revisar(await sb.from('ventas').delete().eq('perfil', perfil));
      revisar(await sb.from('configuracion').delete().eq('perfil', perfil));
    },
  };
}

/** Datos ficticios en memoria: no lee ni escribe la base ni el navegador. */
function almacenDemo() {
  const nada = async () => {};
  return {
    nube: false,
    demo: true,
    async leerTodo() { return window.crearDemo(); },
    guardarAjustes: nada, reemplazarDias: nada, borrarDia: nada, borrarTodo: nada,
  };
}

const MODO_DEMO = new URLSearchParams(location.search).has('demo');
const cfgSupabase = window.CONFIG_SUPABASE;
const DB = MODO_DEMO ? almacenDemo() : (cfgSupabase && cfgSupabase.url && cfgSupabase.anonKey && window.supabase)
  ? almacenSupabase(cfgSupabase)
  : almacenNavegador();

/* ── Guardado ─────────────────────────────────────────────────────── */

let pendienteGuardar = null;

/** Guarda los ajustes. Junta los cambios seguidos en una sola escritura. */
function guardar() {
  clearTimeout(pendienteGuardar);
  pendienteGuardar = setTimeout(async () => {
    const parcial = {};
    for (const k of AJUSTES) parcial[k] = estado[k];
    try {
      await DB.guardarAjustes(parcial);
    } catch (e) {
      brindis('No se pudo guardar. Exporta un respaldo desde el menú ···');
    }
  }, 300);
}

/** Espera a que termine cualquier guardado pendiente. */
async function guardarYa() {
  clearTimeout(pendienteGuardar);
  const parcial = {};
  for (const k of AJUSTES) parcial[k] = estado[k];
  try { await DB.guardarAjustes(parcial); } catch (e) { /* ya se avisó */ }
}

function sembrarBase() {
  // El pan dulce ya viene costeado en el Excel: siembra los que falten.
  // Los que borraste del catálogo se respetan y no vuelven.
  for (const [nombre, d] of Object.entries(CAT.pan)) {
    const k = normalizar(nombre);
    if (!(k in estado.costosManuales) && !estado.ocultos[k]) estado.costosManuales[k] = d.costo;
  }
  for (const [k, v] of Object.entries(MODIFICADORES_BASE)) {
    if (!(k in estado.costosModificadores) && !estado.ocultos[k]) estado.costosModificadores[k] = v;
  }
}

/** Borra un producto o modificador del catálogo. Se puede restaurar. */
function ocultar(clave) {
  estado.ocultos[clave] = true;
  delete estado.costosManuales[clave];
  delete estado.costosModificadores[clave];
  delete estado.preciosManuales[clave];
  estado.yaIncluye = { ...estado.yaIncluye };
  delete estado.yaIncluye[clave];
}

function restaurarOcultos() {
  estado.ocultos = {};
  sembrarBase();
}

/* ── Validación ───────────────────────────────────────────────────────
   Los respaldos son archivos: pueden venir rotos o alterados. De aquí solo
   salen los tipos que la app espera; lo demás se descarta.
   ─────────────────────────────────────────────────────────────────── */

const esObjeto = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

const numeroODefecto = (v, defecto) =>
  (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : defecto);

/** Pasa cada valor por `f` y quita los que regresen null. */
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

/** Solo los ajustes que vengan en `g`, ya con el tipo correcto. */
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

async function cargar() {
  let leido = { dias: {}, ajustes: {} };
  try {
    leido = await DB.leerTodo();
  } catch (e) {
    brindis('No pude leer la base. Reintenta o revisa tu conexión.');
    throw e;
  }

  const crudo = leido.ajustes || {};
  const g = limpiarAjustes(crudo);
  const coco = numeroODefecto(crudo.costoLecheCoco, 0);
  Object.assign(estado, {
    dias: limpiarDias(leido.dias),
    costosManuales: g.costosManuales || {},
    costosModificadores: g.costosModificadores || {},
    jarabe: g.jarabe || estado.jarabe,
    costosReceta: g.costosReceta || {},
    preciosReceta: g.preciosReceta || {},
    preciosManuales: g.preciosManuales || {},
    lecheTabla: g.lecheTabla || {},
    ocultos: g.ocultos || {},
    // Solo se siembra la primera vez. Si ya lo configuraste y borraste todo,
    // se respeta que esté vacío.
    gastosFijos: g.gastosFijos || JSON.parse(JSON.stringify(GASTOS_INICIALES)),
    margenObjetivo: g.margenObjetivo ?? 0.25,
    // 'costoLecheCoco' fue el campo suelto de la primera versión.
    costoLeche: g.costoLeche
      || (coco > 0 ? { coco } : {}),
    mlLeche: g.mlLeche || {},
    yaIncluye: g.yaIncluye || {},
  });

  sembrarBase();
  return leido;
}

/** Si la nube está vacía y hay datos viejos en este navegador, los sube. */
async function migrarDesdeNavegador() {
  let viejo;
  try { viejo = JSON.parse(localStorage.getItem(LLAVE) || 'null'); } catch (e) { return false; }
  if (!viejo) return false;

  const dias = viejo.dias || {};
  const hayAlgo = Object.keys(dias).length || AJUSTES.some((k) => viejo[k] && Object.keys(viejo[k]).length);
  if (!hayAlgo) return false;

  const parcial = {};
  for (const k of AJUSTES) if (viejo[k]) parcial[k] = viejo[k];
  await DB.guardarAjustes(parcial);
  await DB.reemplazarDias(dias);
  return true;
}

/* ─────────────────────────── Lectura del CSV ─────────────────────────── */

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
      // Opcionales: no los usa el cálculo, pero se guardan en la base.
      opcional('Nombre Empleado', f),
      opcional('Canal', f),
    ]);
  }
  if (!Object.keys(porDia).length) throw new Error('No encontré ninguna venta con fecha válida.');
  return porDia;
}

/* ─────────────────────────── Mapeo POS → receta ─────────────────────────── */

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
  // Lattes de sabor: no tienen fila propia, son el latte base más un shot de jarabe.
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

// Precio por litro que trae el Excel. Las columnas ahí se llaman 'LECHE E',
// 'LECHE AL'… y guardan el costo por mililitro. La de coco no existe.
const PRECIO_LECHE_EXCEL = (() => {
  const col = { 'LECHE E': 'entera', 'LECHE D': 'deslactosada', 'LECHE AL': 'almendras' };
  const out = {};
  for (const [k, v] of Object.entries(CAT.insumos)) {
    const t = col[k.toUpperCase()] || (/^LECHE AVENA/.test(k.toUpperCase()) ? 'avena' : null);
    if (t) out[t] = Math.round(v * 1000 * 100) / 100;
  }
  return out;
})();

/** Lo que te cuesta el litro: el tuyo si lo capturaste, si no el del Excel. */
function precioLitro(tipo) {
  const propio = estado.costoLeche && estado.costoLeche[tipo];
  if (propio > 0) return propio;
  return PRECIO_LECHE_EXCEL[tipo] ?? null;
}

/** ¿El costo capturado para esta clave ya trae IVA o comisión adentro? */
function yaIncluyeDe(clave) {
  const v = clave && estado.yaIncluye ? estado.yaIncluye[clave] : null;
  return { iva: !!(v && v.iva), comision: !!(v && v.comision) };
}

/** Prende o apaga una de las dos banderas y limpia la entrada si queda vacía. */
function alternarIncluye(clave, cual) {
  const actual = yaIncluyeDe(clave);
  const nuevo = { ...actual, [cual]: !actual[cual] };
  estado.yaIncluye = { ...estado.yaIncluye };
  if (nuevo.iva || nuevo.comision) estado.yaIncluye[clave] = nuevo;
  else delete estado.yaIncluye[clave];
}

/** Mililitros de leche de una receta: los tuyos si los corregiste, si no los del Excel. */
function mlDe(receta) {
  const propio = estado.mlLeche && estado.mlLeche[receta.nombre];
  return propio != null ? propio : (receta.mlLeche || 0);
}

/**
 * Costo de cada leche para una receta, prorrateado por sus mililitros.
 *
 * Se recalcula siempre desde los ml y el precio por litro en vez de leer los
 * valores que trae el catálogo: así una corrección se refleja de golpe. Da
 * idéntico al Excel cuando no has corregido nada.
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
// Con la que se costea cuando el ticket no dice cual.
const LECHE_PREDETERMINADA = 'entera';

const JARABES = /^(VAINILLA|CARAMELO|CARAMEL|AVELLANA|HAZELNUT|MIEL|HONEY|LAVANDA|PISTACHE|COCONUT|COCO SYRUP|CANELA|CINNAMON|CHOCOLATE|BISCOFF|MOCHA)$/;

const MODIFICADORES_BASE = {
  'COLD FOAM DE VAINILLA': 8.75,
  'COLD FOAM': 8.75,
  'DESCAFEINADO': 0,
  'SHOT EXTRA': 9.24,
};

/** Modificadores que solo dirigen la receta, no cuestan aparte. */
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

/** Clave con la que se guarda el costo manual de un producto sin receta. */
const claveManual = (nombre, tam) => normalizar(tam ? `${nombre} ${tam}` : nombre);

const PALABRAS_VACIAS = new Set(['DE', 'CON', 'Y', 'O', 'LA', 'EL', 'LOS', 'LAS', 'PZS', 'PZ', 'ML', 'GR']);

/** Precio de lista del menú. `tam` puede venir como '16oz', '16 oz' o vacío. */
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

/** Busca en la hoja de pan el artículo que más se parece, para proponer su costo. */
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

/* ─────────────────────────── Motor de costeo ─────────────────────────── */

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

  // ¿Frío o caliente? Lo dicta el modificador; si no viene, manda el menú.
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
      // Si corregiste el costo a mano, ese manda sobre el del Excel.
      const propio = estado.costosReceta[hit.receta.nombre];
      linea.insumos = propio ?? hit.receta.insumos;
      if (propio != null) {
        linea.corregido = true;
        linea.notas.push(`Insumos corregidos a mano: ${pesos(propio)} en vez de ${pesos(hit.receta.insumos)}`);
      }
      if (!hit.exacta) linea.notas.push(`No hay receta de ${oz} oz; se usó la de ${hit.receta.oz} oz`);
      if (!hit.mismaTemp) linea.notas.push(`No hay versión ${frio ? 'fría' : 'caliente'}; se usó la ${hit.receta.frio ? 'fría' : 'caliente'}`);

      // La leche no viene en insumos: se suma aparte, la que diga el ticket.
      const r = hit.receta;
      const leches = lechesDe(r);
      if (Object.keys(leches).length) {
        const hallada = LECHES.find(([re]) => nm.some((t) => re.test(t)));
        let tipo = hallada && hallada[1];

        // La de coco solo sirve si ya capturaste su precio por litro.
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

  // Producto sin receta: costo capturado a mano.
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

  // Modificadores que suman costo (los de leche y temperatura ya se resolvieron).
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
    // Igual que tu Excel: la comisión entra al costo bruto y luego todo lleva IVA.
    // Salvo que hayas marcado que el costo capturado ya los trae adentro.
    const inc = yaIncluyeDe(linea.claveCosto);
    linea.yaIncluye = inc;

    const insumosFinal = inc.iva ? linea.insumos : linea.insumos * (1 + IVA);
    // Si la comisión ya venía en el costo, no se suma otra vez. Si no, se suma
    // con su propio IVA — ese lo lleva aunque los insumos ya vinieran con él.
    const comisionUnitaria = inc.comision ? 0 : precioUnitario * COMISION;
    linea.comision = comisionUnitaria * cantidad;

    linea.costo = (insumosFinal + comisionUnitaria * (1 + IVA)) * cantidad;
    linea.utilidad = linea.venta - linea.costo;
    linea.margen = linea.venta ? linea.utilidad / linea.venta : null;
  }
  return linea;
}

/* ─────────────────────────── Punto de equilibrio ─────────────────────────── */

const gastos = () => estado.gastosFijos || { partidas: [], diasAbierto: 25 };

const totalGastosFijos = () =>
  gastos().partidas.reduce((s, p) => s + (Number(p.monto) || 0), 0);

/**
 * Cuánto tienes que vender para cubrir los gastos fijos.
 *
 * Usa tu margen REAL medido, no uno supuesto: si tu margen baja, la meta sube.
 * Ese margen sale de la venta costeada, así que cuando falta costear mucho del
 * día el número es menos confiable — por eso se devuelve la cobertura.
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

/* ─────────────────────────── Agregación ─────────────────────────── */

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

/* ─────────────────────────── Señales: alertas y tendencias ─────────────────────────── */

/** Todos los días cargados, del más viejo al más nuevo, ya analizados. */
const diasAnalizados = () => Object.keys(estado.dias).sort().map(analizar);

/**
 * Cosas que merecen tu atención, ordenadas por dinero en juego.
 *
 * Cada alerta lleva el monto que representa para poder priorizarlas: no es lo
 * mismo un pan al 15% que se vende 1 vez al mes, que $1,350 sin costear.
 */
function alertas() {
  const dias = diasAnalizados();
  const out = [];
  if (!dias.length) return out;

  const objetivo = estado.margenObjetivo ?? 0.25;
  const pe = puntoEquilibrio();

  // ── Días que no cubrieron los gastos fijos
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

  // ── Venta sin costear: no es que pierdas, es que no sabes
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

  // ── Productos por debajo de tu margen objetivo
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

  // ── Cortesías y ventas en cero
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

  // ── Modificadores sin costo definido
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

  // ── Lo cobrado no coincide con el precio de lista
  const desfases = new Map();
  for (const d of dias) {
    for (const l of d.lineas) {
      const lista = precioMenu(l.nombre, l.tam);
      if (lista == null || !l.precioUnitario) continue;
      // Los modificadores suben el precio legítimamente; solo miramos cobros por DEBAJO.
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

  // ── Productos cuyo margen viene cayendo (necesita al menos 2 días)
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

/** Comparación entre la primera y la segunda mitad de los días cargados. */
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

  // Productos que más se movieron entre las dos mitades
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

  // Cómo se comporta cada día de la semana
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

/* ─────────────────────────── Render: día ─────────────────────────── */

function animarCifra(el, destino, formato) {
  const inicio = performance.now(), dur = 900;
  const desde = Number(el.dataset.valor || 0);
  el.dataset.valor = destino;
  const paso = (t) => {
    const p = Math.min(1, (t - inicio) / dur);
    const e = 1 - Math.pow(1 - p, 4);
    el.textContent = formato(desde + (destino - desde) * e);
    if (p < 1) requestAnimationFrame(paso);
  };
  requestAnimationFrame(paso);
}

function pintarDia() {
  const iso = estado.diaActivo;
  $('#vacio').hidden = !!iso;
  $('#contenido-dia').hidden = !iso;
  if (!iso) return;

  const a = analizar(iso);
  $('#fecha-larga').textContent = fechaLarga(iso);

  const grande = $('#utilidad-grande');
  grande.classList.toggle('negativo', a.utilidad < 0);
  animarCifra(grande, a.utilidad, (v) => pesos(v, 0));
  animarCifra($('#margen-grande'), a.margen, (v) => pct(v));

  $('#cobertura-pie').innerHTML = a.cobertura >= 0.999
    ? `Sobre <strong>${pesos(a.venta, 0)}</strong> de venta en <strong>${a.tickets}</strong> tickets. Todo el día está costeado.`
    : `Calculado sobre <strong>${pesos(a.ventaCosteada, 0)}</strong> de los <strong>${pesos(a.venta, 0)}</strong> vendidos — el <strong>${pct(a.cobertura, 0)}</strong> del día.`;

  animarCifra($('#st-venta'), a.venta, (v) => pesos(v, 0));
  $('#st-venta-pie').textContent = `${a.piezas} piezas · ${a.tickets} tickets`;
  animarCifra($('#st-costo'), a.costo, (v) => pesos(v, 0));
  $('#st-costo-pie').textContent = a.cobertura >= 0.999
    ? 'con IVA y comisión'
    : `con IVA y comisión, sobre ${pesos(a.ventaCosteada, 0)} de venta`;
  animarCifra($('#st-ticket'), a.tickets ? a.venta / a.tickets : 0, (v) => pesos(v, 0));
  $('#st-ticket-pie').textContent = `${a.tickets ? (a.piezas / a.tickets).toFixed(1) : 0} piezas por ticket`;
  animarCifra($('#st-uxt'), a.tickets ? a.utilidad / a.tickets : 0, (v) => pesos(v, 0));
  $('#st-uxt-pie').textContent = 'de lo costeado';

  // Aviso de cobertura
  const aviso = $('#aviso-cobertura');
  const faltan = a.pendientes.length;
  if (faltan || a.modsFaltantes.length) {
    const partes = [];
    if (faltan) partes.push(`<strong>${faltan} producto${faltan > 1 ? 's' : ''}</strong> por ${pesos(a.venta - a.ventaCosteada, 0)} sin costo`);
    if (a.modsFaltantes.length) partes.push(`<strong>${a.modsFaltantes.length} modificador${a.modsFaltantes.length > 1 ? 'es' : ''}</strong> sin definir`);
    aviso.innerHTML = `${partes.join(' y ')}. Quedan fuera del margen hasta que los captures en <a data-ir="catalogo">Catálogo</a>.`;
    aviso.hidden = false;
  } else aviso.hidden = true;

  // ¿El día alcanzó para pagar los gastos fijos?
  const pe = puntoEquilibrio();
  const bloque = $('#bloque-equilibrio');
  bloque.hidden = !pe.listo;
  if (pe.listo) {
    const avance = a.venta / pe.diario;
    const falta = pe.diario - a.venta;
    const cubierto = falta <= 0;
    // Cuánto de los gastos fijos del día pagó lo que vendiste.
    const fijosDelDia = pe.fijos / pe.dias;
    const aporte = a.venta * pe.margen;

    const sobra = aporte - fijosDelDia;

    bloque.className = `equilibrio ${cubierto ? 'logrado' : 'corto'}`;
    bloque.innerHTML = `
      <div class="equilibrio-fila">
        <div>
          <p class="etiqueta">Punto de equilibrio del día</p>
          <p class="equilibrio-titular">${cubierto
    ? `Cubriste el día y sobraron ${pesos(sobra, 0)}`
    : `Te faltaron ${pesos(falta, 0)} de venta`}</p>
        </div>
        <p class="equilibrio-pct ${cubierto ? '' : 'corto'}">${pct(avance, 0)}</p>
      </div>
      <div class="equilibrio-pista">
        <span class="equilibrio-relleno" style="width:${Math.min(100, avance * 100).toFixed(1)}%"></span>
      </div>

      <div class="equilibrio-cuenta">
        <div class="ec-fila">
          <span>Vendiste</span><span>${pesos(a.venta, 0)}</span>
        </div>
        <div class="ec-fila ec-tenue">
          <span>De cada peso te quedan ${(pe.margen * 100).toFixed(0)} centavos<em>lo demás se va en insumos, IVA y comisión</em></span>
          <span>× ${pct(pe.margen, 0)}</span>
        </div>
        <div class="ec-fila ec-suma">
          <span>Te quedaron</span><span>${pesos(aporte, 0)}</span>
        </div>
        <div class="ec-fila">
          <span>Gastos fijos del día<em>${pesos(pe.fijos, 0)} al mes ÷ ${pe.dias} días abiertos</em></span>
          <span>− ${pesos(fijosDelDia, 0)}</span>
        </div>
        <div class="ec-fila ec-total">
          <span>${cubierto ? 'Te sobró' : 'Te faltó'}</span>
          <span>${pesos(Math.abs(sobra), 0)}</span>
        </div>
      </div>
      <p class="equilibrio-detalle">
        Para quedar en ceros necesitabas vender <strong>${pesos(pe.diario, 0)}</strong>.
      </p>`;
  }

  // Barras por categoría
  const menus = a.porMenu.filter((m) => m.utilidad !== 0 || m.sinCosto).sort((x, y) => y.utilidad - x.utilidad);
  const tope = Math.max(...menus.map((m) => Math.abs(m.utilidad)), 1);
  $('#barras-categoria').innerHTML = menus.map((m, i) => `
    <div class="barra-fila">
      <div class="barra-pista" style="width:${(Math.abs(m.utilidad) / tope) * 100}%;animation-delay:${i * 45}ms"></div>
      <div class="barra-nombre">${esc(m.etiqueta)}
        <small>${pesos(m.venta, 0)} vendidos${m.sinCosto ? ` · ${pesos(m.sinCosto, 0)} sin costear` : ''}</small>
      </div>
      <div class="barra-valor">${pesos(m.utilidad, 0)}<br>
        <small style="color:var(--tinta-suave);font-size:.72rem">${m.margen == null ? '—' : pct(m.margen, 0)}</small>
      </div>
    </div>`).join('') || '<p class="vacio-bloque">Sin datos</p>';

  // Ranking de productos
  const top = [...a.porProducto].sort((x, y) => y.utilidad - x.utilidad).slice(0, 8);
  $('#ranking-productos').innerHTML = top.map((p) => `
    <li>
      <div class="ranking-nombre">${esc(p.etiqueta)}<small>${p.cantidad} pz · ${pesos(p.venta, 0)}</small></div>
      <div class="ranking-valor">${pesos(p.utilidad, 0)}<small>${p.margen == null ? '' : pct(p.margen, 0)}</small></div>
    </li>`).join('') || '<p class="vacio-bloque">Sin datos</p>';

  // Columnas por hora
  const maxH = Math.max(...a.porHora.map((h) => h.utilidad), 1);
  $('#columnas-hora').innerHTML = a.porHora.map((h, i) => {
    const alto = Math.max(2, (Math.max(0, h.utilidad) / maxH) * 100);
    const et = `${h.hora % 12 === 0 ? 12 : h.hora % 12}${h.hora < 12 ? 'a' : 'p'}`;
    return `<div class="columna">
      <div class="columna-globo">${pesos(h.utilidad, 0)} · ${pesos(h.venta, 0)} venta</div>
      <div class="columna-barra${h.utilidad < 0 ? ' negativa' : ''}" style="height:${alto}%;animation-delay:${i * 40}ms"></div>
      <div class="columna-etiqueta">${et}</div>
    </div>`;
  }).join('') || '<p class="vacio-bloque">Sin datos de hora</p>';
}

/* ─────────────────────────── Render: productos ─────────────────────────── */

function pintarProductos() {
  const iso = estado.diaActivo;
  const cuerpo = $('#tabla-productos tbody');
  if (!iso) { cuerpo.innerHTML = '<tr><td colspan="6" class="vacio-bloque">Carga primero la venta de un día.</td></tr>'; return; }

  const a = analizar(iso);
  const menus = ['todos', ...new Set(a.lineas.map((l) => l.menu).filter(Boolean))];
  $('#filtros-menu').innerHTML = menus.map((m) =>
    `<button class="filtro${estado.filtroMenu === m ? ' activo' : ''}" data-menu="${esc(m)}">${m === 'todos' ? 'Todo' : esc(m)}</button>`).join('');

  // Reagrupa por producto conservando categoría y estado.
  const m = new Map();
  for (const l of a.lineas) {
    if (estado.filtroMenu !== 'todos' && l.menu !== estado.filtroMenu) continue;
    const k = `${l.nombre}|${l.tam}`;
    const e = m.get(k) || { nombre: l.nombre, tam: l.tam, menu: l.menu, receta: l.receta, cantidad: 0, venta: 0, costo: 0, utilidad: 0, sinCosto: false, notas: new Set() };
    e.cantidad += l.cantidad; e.venta += l.venta;
    if (l.estado === 'sin-costo') e.sinCosto = true;
    else { e.costo += l.costo; e.utilidad += l.utilidad; }
    l.notas.forEach((n) => e.notas.add(n));
    m.set(k, e);
  }

  const filas = [...m.values()].map((e) => ({ ...e, margen: e.sinCosto ? null : (e.venta ? e.utilidad / e.venta : null) }));
  const { col, asc } = estado.orden;
  filas.sort((x, y) => {
    const a1 = col === 'nombre' ? x.nombre : (x[col] ?? -Infinity);
    const b1 = col === 'nombre' ? y.nombre : (y[col] ?? -Infinity);
    const r = typeof a1 === 'string' ? a1.localeCompare(b1, 'es') : a1 - b1;
    return asc ? r : -r;
  });

  cuerpo.innerHTML = filas.map((f) => {
    const clase = f.margen == null ? '' : f.margen >= 0.45 ? '' : f.margen >= 0.3 ? 'bajo' : 'malo';
    return `<tr>
      <td>${esc(f.nombre)}${f.tam ? ` <span style="color:var(--tinta-suave)">${esc(f.tam)}</span>` : ''}
        ${f.sinCosto ? '<span class="pastilla pastilla-alerta">sin costo</span>' : ''}
        <span class="sub-celda">${f.sinCosto ? 'Captúralo en Catálogo' : esc(f.receta)}${f.notas.size ? ` · ${esc([...f.notas][0])}` : ''}</span></td>
      <td class="num">${f.cantidad}</td>
      <td class="num">${pesos(f.venta)}</td>
      <td class="num">${f.sinCosto ? '—' : pesos(f.costo)}</td>
      <td class="num">${f.sinCosto ? '—' : pesos(f.utilidad)}</td>
      <td class="num">${f.margen == null ? '—' : `<span class="medidor">${pct(f.margen, 0)}
        <span class="medidor-pista"><span class="medidor-relleno ${clase}" style="width:${Math.max(0, Math.min(100, f.margen * 100))}%"></span></span></span>`}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="6" class="vacio-bloque">Sin productos en esta categoría.</td></tr>';

  $$('#tabla-productos th.orden').forEach((th) => {
    th.classList.toggle('activa', th.dataset.col === col);
    th.classList.toggle('asc', th.dataset.col === col && asc);
  });
}

/* ─────────────────────────── Render: catálogo ─────────────────────────── */

function fichaCosto(clave, nombre, meta, valor, precio, pendiente, sugerencia, origenPrecio, precioLista) {
  // Si marcaste que el costo ya trae IVA o comisión, no se vuelven a sumar.
  const inc = yaIncluyeDe(clave);
  const comision = inc.comision ? 0 : (precio || 0) * COMISION;
  const costoTotal = valor == null ? null
    : (inc.iva ? valor : valor * (1 + IVA)) + comision * (1 + IVA);
  const iva = costoTotal == null ? null : costoTotal - valor - comision;
  const margen = costoTotal != null && precio ? (precio - costoTotal) / precio : null;
  const precioPropio = estado.preciosManuales[clave];

  const renglon = (etiqueta, monto, clase = '') =>
    `<div class="desglose-fila ${clase}"><span>${etiqueta}</span><span>${pesos(monto)}</span></div>`;

  const interruptores = `
    <div class="incluye">
      <span class="incluye-titulo">El costo ya trae</span>
      <button class="pastilla-switch${inc.iva ? ' prendido' : ''}"
        data-incluye="${esc(clave)}" data-cual="iva">IVA</button>
      <button class="pastilla-switch${inc.comision ? ' prendido' : ''}"
        data-incluye="${esc(clave)}" data-cual="comision">comisión</button>
    </div>`;

  return `<div class="ficha${pendiente ? ' pendiente' : ''}">
    <div class="ficha-nombre">${esc(nombre)}${pendiente ? '' :
    `<button class="borrar-ficha" data-ocultar="${esc(clave)}" title="Quitar del catálogo">×</button>`}</div>
    <div class="ficha-meta">${esc(meta)}</div>
    <div class="ficha-campos">
      <div class="ficha-campo">
        <label>Insumos</label>
        <input type="number" step="0.01" min="0" data-costo-manual="${esc(clave)}" value="${valor ?? ''}" placeholder="0.00">
      </div>
      <div class="ficha-campo">
        <label>Precio</label>
        <input type="number" step="0.01" min="0" data-precio-manual="${esc(clave)}"
          value="${precioPropio ?? ''}" placeholder="${precioLista != null ? precioLista.toFixed(2) : '0.00'}">
      </div>
    </div>
    ${interruptores}
    <div class="ficha-resultado">${
      costoTotal == null ? 'Sin costo: queda fuera del margen' : `
      <div class="desglose">
        ${renglon('Insumos', valor)}
        ${inc.comision
          ? '<div class="desglose-fila tenue"><span>Comisión</span><span>ya incluida</span></div>'
          : precio
            ? renglon(`Comisión ${pct(COMISION, 1)}`, comision)
            : '<div class="desglose-fila tenue"><span>Comisión</span><span>sin precio de venta</span></div>'}
        ${inc.iva && !comision
          ? '<div class="desglose-fila tenue"><span>IVA</span><span>ya incluido</span></div>'
          : renglon(`IVA ${pct(IVA, 0)}${inc.iva ? ' de la comisión' : ''}`, iva)}
        ${renglon('Costo final', costoTotal, 'desglose-total')}
        ${precio ? `<div class="desglose-fila desglose-margen">
          <span>Margen sobre ${pesos(precio, 0)}${
  origenPrecio ? ` <em class="marca-excel">${origenPrecio}</em>` : ''}</span>
          <span class="${margen < (estado.margenObjetivo ?? .25) ? 'malo' : ''}">${pct(margen, 0)}</span></div>` : ''}
      </div>`
    }</div>
    ${sugerencia ? `<button class="sugerencia" data-sugerir="${esc(clave)}" data-valor="${sugerencia.costo}">
      ¿Es tu <em>${esc(sugerencia.articulo.toLowerCase())}</em>? Usar ${pesos(sugerencia.costo, 0)}
    </button>` : ''}
  </div>`;
}

function pintarCatalogo() {
  const a = estado.diaActivo ? analizar(estado.diaActivo) : null;

  // Pendientes del día activo
  const pend = a ? a.pendientes : [];
  $('#bloque-pendientes').hidden = false;
  $('#lista-pendientes').innerHTML = pend.length
    ? `<div class="fichas">${pend.map((p) => {
      const propio = estado.preciosManuales[p.clave];
      return fichaCosto(
        p.clave, `${p.nombre}${p.tam ? ` · ${p.tam}` : ''}`,
        `${p.menu} · ${p.cantidad} pz · se vendió a ${pesos(p.precio, 0)}`,
        null, propio ?? p.precio, true, sugerirCosto(p.nombre),
        propio != null ? 'que tú pusiste' : null, p.precio);
    }).join('')}</div>`
    : a
      ? '<p class="vacio-bloque">Todo el día está costeado. Nada pendiente.</p>'
      : `<p class="vacio-bloque">Aquí aparecen los productos que se vendieron y no tienen costo,
         con un espacio para capturarlo.<br><br>
         <button class="btn btn-solido" data-ir="dia">Carga primero la venta de un día</button></p>`;

  // Costos manuales ya capturados. Si el producto se vendió en el día activo,
  // le prestamos su precio para poder mostrar comisión y margen.
  const precios = new Map();
  if (a) {
    for (const l of a.lineas) {
      for (const k of new Set([claveManual(l.nombre, l.tam), normalizar(l.nombre)])) {
        const e = precios.get(k) || { venta: 0, cantidad: 0, menu: l.menu };
        e.venta += l.venta; e.cantidad += l.cantidad;
        precios.set(k, e);
      }
    }
  }
  const manuales = Object.entries(estado.costosManuales).sort((x, y) => x[0].localeCompare(y[0], 'es'));
  // Si no se vendió hoy: primero el menú, y solo si tampoco está ahí, el Excel.
  const preciosExcel = new Map(
    Object.entries(CAT.pan).filter(([, d]) => d.precio).map(([n, d]) => [normalizar(n), d.precio]));

  $('#lista-manuales').innerHTML = manuales.length
    ? `<div class="fichas">${manuales.map(([k, v]) => {
      const d = precios.get(k);
      const precioReal = d && d.cantidad ? d.venta / d.cantidad : null;
      const deMenu = precioMenu(k, '');
      const propio = estado.preciosManuales[k];
      // El de lista es el que se propone; el tuyo, si lo capturaste, manda.
      const lista = precioReal ?? deMenu ?? preciosExcel.get(k) ?? null;
      const precio = propio ?? lista;
      const origen = propio != null ? 'que tú pusiste'
        : precioReal ? null
          : deMenu != null ? 'del menú'
            : lista != null ? 'del Excel' : null;
      const meta = precioReal
        ? `${d.menu} · ${d.cantidad} pz hoy · se vendió a ${pesos(precioReal, 0)}`
        : lista != null
          ? `No se vendió en este día · precio de ${deMenu != null ? 'menú' : 'Excel'} ${pesos(lista, 0)}`
          : 'Costo capturado · sin precio de venta';
      return fichaCosto(k, k.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()),
        meta, v, precio, false, null, origen, lista);
    }).join('')}</div>`
    : '<p class="vacio-bloque">Aún no capturas ningún costo a mano.</p>';

  // Lo que borraste del catálogo, por si te arrepientes.
  const ocultos = Object.keys(estado.ocultos);
  $('#bloque-ocultos').hidden = !ocultos.length;
  if (ocultos.length) {
    $('#lista-ocultos').innerHTML = ocultos.sort()
      .map((k) => `<span class="pastilla-oculto">${esc(k.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()))}</span>`)
      .join('');
    $('#conteo-ocultos').textContent = ocultos.length === 1
      ? '1 producto quitado del catálogo'
      : `${ocultos.length} productos quitados del catálogo`;
  }

  // Precio por litro de cada leche
  $('#leches-precio').innerHTML = TIPOS_LECHE.map((t) => {
    const propio = (estado.costoLeche || {})[t];
    const excel = PRECIO_LECHE_EXCEL[t];
    const usado = precioLitro(t);
    return `<div class="leche-precio${propio > 0 ? ' propia' : ''}${usado ? '' : ' sin-precio'}">
      <span class="leche-precio-nombre">${ETIQUETA_LECHE[t]}
        ${propio > 0 ? `<button class="revertir" data-revertir-leche="${t}"
          title="Volver al precio del Excel (${pesos(excel, 0)})">revertir</button>` : ''}</span>
      <span class="leche-precio-campo">
        <input type="number" step="0.5" min="0" data-costo-leche="${t}"
          value="${propio > 0 ? propio : ''}" placeholder="${excel != null ? excel.toFixed(2) : 'sin precio'}">
      </span>
      <span class="leche-precio-pie">${usado
    ? `${pesos(usado / 1000 * 450)} en un latte de 16 oz`
    : 'No aparece como opción hasta que la captures'}</span>
    </div>`;
  }).join('');

  // Modificadores. Las leches ya no van aquí: se cobran por ml, no como extra fijo.
  const vistos = new Set(Object.keys(estado.costosModificadores));
  if (a) a.modsFaltantes.forEach((m) => vistos.add(m));
  for (const k of vistos) {
    if (estado.ocultos[k] || LECHES.some(([re]) => re.test(k))) vistos.delete(k);
  }
  $('#lista-modificadores').innerHTML = `
    <div class="fichas">
      ${[...vistos].sort().map((k) => {
    const v = estado.costosModificadores[k];
    return `<div class="ficha${v == null ? ' pendiente' : ''}">
          <div class="ficha-nombre">${esc(k.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()))}<button
            class="borrar-ficha" data-ocultar="${esc(k)}" title="Quitar del catálogo">×</button></div>
          <div class="ficha-campo">
            <label>Costo</label>
            <input type="number" step="0.01" min="0" data-costo-mod="${esc(k)}" value="${v ?? ''}" placeholder="0.00">
          </div>
          <div class="ficha-resultado">${v == null ? 'Sin definir: no suma al costo' : 'Se suma a los insumos de la bebida'}</div>
        </div>`;
  }).join('')}
      ${[12, 16, 20].map((oz) => `<div class="ficha">
        <div class="ficha-nombre">Shot de jarabe · ${oz} oz</div>
        <div class="ficha-meta">Lattes de sabor y jarabes extra</div>
        <div class="ficha-campo"><label>Costo</label>
          <input type="number" step="0.01" min="0" data-jarabe="${oz}" value="${estado.jarabe[oz]}"></div>
        <div class="ficha-resultado">Sale de tu fila <em>Latte con jarabe</em></div>
      </div>`).join('')}
    </div>`;

  // Recetas del Excel
  $('#nombre-fuente').textContent = CAT.fuente;
  $('#vigencia-menu').textContent = MENU.vigencia;
  $('#tabla-recetas tbody').innerHTML = CAT.recetas
    .slice().sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'))
    .map((r) => {
      const leches = lechesDe(r);
      const conLeche = Object.keys(leches).length > 0;
      let sel = estado.lecheTabla[r.nombre] || LECHE_PREDETERMINADA;
      // Si eligió coco y todavía no hay precio por litro, se cae a la base.
      if (conLeche && leches[sel] == null) sel = LECHE_PREDETERMINADA;
      const propio = estado.costosReceta[r.nombre];
      const mlPropio = estado.mlLeche[r.nombre];
      const base = propio ?? r.insumos;
      const insumos = conLeche ? base + leches[sel] : base;
      // Mismo orden que el Excel: la comisión entra al bruto y luego todo lleva IVA.
      // Precio: primero el tuyo, luego el del menú, y al último el del Excel.
      const deMenu = precioMenu(r.base, r.oz ? `${r.oz}oz` : '');
      const precioPropio = estado.preciosReceta[r.nombre];
      const precioLista = deMenu ?? r.precioExcel;
      const precio = precioPropio ?? precioLista;
      const inc = yaIncluyeDe(r.nombre);
      const comision = inc.comision ? 0 : (precio || 0) * COMISION;
      const costo = (inc.iva ? insumos : insumos * (1 + IVA)) + comision * (1 + IVA);
      const margen = precio ? (precio - costo) / precio : null;
      const corregida = propio != null || precioPropio != null || mlPropio != null
        || inc.iva || inc.comision;
      return `<tr${corregida ? ' class="fila-corregida"' : ''}>
      <td>${r.nombre}${corregida
  ? ` <button class="revertir" data-revertir="${r.nombre}" title="Volver a los valores del Excel y del menú">revertir</button>`
  : ''}</td>
      <td class="num"><input class="celda-num" type="number" step="0.01" min="0"
        data-costo-receta="${r.nombre}" value="${propio ?? ''}" placeholder="${r.insumos.toFixed(2)}"></td>
      <td class="num"><input class="celda-num celda-ml${mlPropio != null ? ' celda-propia' : ''}"
        type="number" step="5" min="0" data-ml-receta="${r.nombre}"
        value="${mlPropio ?? ''}" placeholder="${r.mlLeche || 0}"
        title="Mililitros de leche que lleva la receta"></td>
      ${TIPOS_LECHE.map((t) => `<td class="num${conLeche && t === sel ? ' leche-elegida' : ''}">${
        conLeche && leches[t] != null ? pesos(leches[t]) : '—'}</td>`).join('')}
      <td>${conLeche ? `<select class="sel-leche" data-leche-receta="${r.nombre}">${
        TIPOS_LECHE.filter((t) => leches[t] != null)
          .map((t) => `<option value="${t}"${t === sel ? ' selected' : ''}>${ETIQUETA_LECHE[t]}</option>`).join('')
      }</select>` : '<span class="tenue">sin leche</span>'}</td>
      <td class="num">${pesos(insumos)}</td>
      <td class="celda-incluye">
        <button class="pastilla-switch${inc.iva ? ' prendido' : ''}"
          data-incluye="${r.nombre}" data-cual="iva" title="El costo ya trae IVA">IVA</button>
        <button class="pastilla-switch${inc.comision ? ' prendido' : ''}"
          data-incluye="${r.nombre}" data-cual="comision" title="El costo ya trae comisión">com</button>
      </td>
      <td class="num tenue">${inc.comision ? 'incluida' : precio ? pesos(comision) : '—'}</td>
      <td class="num fuerte">${pesos(costo)}</td>
      <td class="num"><input class="celda-num${precioPropio != null ? ' celda-propia' : ''}"
        type="number" step="0.01" min="0" data-precio-receta="${r.nombre}"
        value="${precioPropio ?? ''}" placeholder="${precioLista != null ? precioLista.toFixed(2) : '—'}"
        title="${precioLista != null ? `Del ${deMenu != null ? 'menú' : 'Excel'}: ${pesos(precioLista, 0)}` : 'Sin precio de lista'}"></td>
      <td class="num fuerte ${margen != null && margen < (estado.margenObjetivo ?? .25) ? 'malo' : ''}">${
        margen != null ? pct(margen, 0) : '—'}</td>
    </tr>`;
    }).join('');
}

/* ─────────────────────────── Render: histórico ─────────────────────────── */

function pintarHistorico() {
  const dias = Object.keys(estado.dias).sort();
  const cuerpo = $('#tabla-historico tbody');
  if (!dias.length) {
    $('#columnas-historico').innerHTML = '';
    cuerpo.innerHTML = '<tr><td colspan="7" class="vacio-bloque">Todavía no cargas ningún día.</td></tr>';
    return;
  }

  const res = dias.map(analizar);
  const tope = Math.max(...res.map((r) => r.utilidad), 1);
  $('#columnas-historico').innerHTML = res.map((r, i) => {
    const [, m, d] = r.iso.split('-');
    return `<div class="columna" data-ir-dia="${r.iso}" style="cursor:pointer">
      <div class="columna-globo">${fechaLarga(r.iso)} · ${pesos(r.utilidad, 0)}</div>
      <div class="columna-barra${r.utilidad < 0 ? ' negativa' : ''}" style="height:${Math.max(2, (Math.max(0, r.utilidad) / tope) * 100)}%;animation-delay:${i * 40}ms"></div>
      <div class="columna-etiqueta">${d}/${m}</div>
    </div>`;
  }).join('');

  cuerpo.innerHTML = res.slice().reverse().map((r) => `<tr>
    <td><a data-ir-dia="${r.iso}" style="cursor:pointer;text-decoration:underline;text-underline-offset:2px">${fechaLarga(r.iso)}</a>
      ${r.cobertura < 0.999 ? `<span class="sub-celda">${pct(r.cobertura, 0)} costeado</span>` : ''}</td>
    <td class="num">${r.tickets}</td>
    <td class="num">${pesos(r.venta, 0)}${r.cobertura < 0.999 ? `<span class="sub-celda">${pesos(r.ventaCosteada, 0)} costeado</span>` : ''}</td>
    <td class="num">${pesos(r.costo, 0)}</td>
    <td class="num">${pesos(r.utilidad, 0)}</td>
    <td class="num">${pct(r.margen, 0)}</td>
    <td class="num"><button class="enlace-borrar" data-borrar-dia="${r.iso}">Quitar</button></td>
  </tr>`).join('');
}

/* ─────────────────────────── Navegación ─────────────────────────── */

/* ─────────────────────────── Render: alertas y tendencias ─────────────────────────── */

const ETIQUETA_NIVEL = { alto: 'Atender', medio: 'Revisar', bajo: 'Menor' };

function pintarSenales() {
  const lista = alertas();

  // Punto rojo en la pestaña cuando hay algo grave
  const chispa = $('#chispa-alertas');
  const graves = lista.filter((a) => a.nivel === 'alto').length;
  chispa.hidden = !graves;
  chispa.textContent = graves || '';

  $('#lista-alertas').innerHTML = lista.length
    ? `<div class="alertas">${lista.map((a) => `
      <article class="alerta nivel-${a.nivel}">
        <div class="alerta-marca">${ETIQUETA_NIVEL[a.nivel]}</div>
        <div class="alerta-cuerpo">
          <h4>${esc(a.titulo)}</h4>
          <p>${esc(a.detalle)}</p>
        </div>
        <div class="alerta-lado">
          ${a.monto > 0 ? `<span class="alerta-monto">${pesos(a.monto, 0)}</span>` : ''}
          <button class="revertir" data-ir="${a.ir}">ir a ${a.ir === 'catalogo' ? 'Catálogo'
    : a.ir === 'productos' ? 'Productos' : 'Gastos'}</button>
        </div>
      </article>`).join('')}</div>`
    : `<p class="vacio-bloque">${Object.keys(estado.dias).length
      ? 'Nada que revisar. Todo está costeado y dentro de tus márgenes.'
      : 'Carga un día de ventas y aquí te digo qué revisar.'}</p>`;

  // ── Tendencias
  const t = tendencias();
  const sub = $('#sub-tendencias');
  const cuerpo = $('#cuerpo-tendencias');

  if (!t.suficiente) {
    sub.textContent = '';
    cuerpo.innerHTML = `<p class="vacio-bloque">
      ${t.dias === 0 ? 'Sin días cargados todavía.'
    : 'Con un solo día no hay con qué comparar. Carga otro y aquí aparece cómo vas: qué sube, qué baja, y qué días te funcionan mejor.'}
    </p>`;
    return;
  }

  sub.textContent = `${t.dias} días cargados`;
  const dif = t.ahora.ventaDia - t.antes.ventaDia;
  const difMargen = t.ahora.margen - t.antes.margen;
  // Un cambio mínimo es ruido, no tendencia: se pinta neutro.
  const flecha = (n, umbral) => (n > umbral ? '↑' : n < -umbral ? '↓' : '·');
  const signo = (n, umbral) => (n > umbral ? 'sube' : n < -umbral ? 'baja' : '');

  cuerpo.innerHTML = `
    <div class="comparativa">
      <div class="comparativa-celda">
        <p class="etiqueta">Venta por día</p>
        <p class="comparativa-cifra">${pesos(t.ahora.ventaDia, 0)}</p>
        <p class="comparativa-pie ${signo(dif, 1)}">
          ${flecha(dif, 1)} ${pesos(Math.abs(dif), 0)} contra los ${t.antes.dias} días anteriores
        </p>
      </div>
      <div class="comparativa-celda">
        <p class="etiqueta">Margen</p>
        <p class="comparativa-cifra">${pct(t.ahora.margen, 1)}</p>
        <p class="comparativa-pie ${signo(difMargen, .005)}">
          ${Math.abs(difMargen) < .005 ? 'Sin cambio contra antes'
    : `${flecha(difMargen, .005)} ${pct(Math.abs(difMargen), 1)} contra antes`}
        </p>
      </div>
      ${t.pe.listo ? `<div class="comparativa-celda">
        <p class="etiqueta">Días que cubrieron gastos</p>
        <p class="comparativa-cifra">${t.resumen.filter((d) => d.cubrio).length} <small>de ${t.dias}</small></p>
        <p class="comparativa-pie">Meta: ${pesos(t.pe.diario, 0)} al día</p>
      </div>` : ''}
    </div>

    <div class="rejilla-dos rejilla-tendencias">
      <section class="bloque">
        <h3 class="titulo-bloque">Van subiendo <span class="sub">venta promedio por día</span></h3>
        ${t.suben.length ? `<div class="barras">${t.suben.map((m) => `
          <div class="barra-fila">
            <span class="barra-nombre">${esc(m.nombre)}<small>de ${pesos(m.antes, 0)} a ${pesos(m.ahora, 0)}</small></span>
            <span class="barra-valor sube">+${pesos(m.cambio, 0)}</span>
          </div>`).join('')}</div>` : '<p class="vacio-bloque">Nada creció todavía.</p>'}
      </section>
      <section class="bloque">
        <h3 class="titulo-bloque">Van bajando <span class="sub">venta promedio por día</span></h3>
        ${t.bajan.length ? `<div class="barras">${t.bajan.map((m) => `
          <div class="barra-fila">
            <span class="barra-nombre">${esc(m.nombre)}<small>de ${pesos(m.antes, 0)} a ${pesos(m.ahora, 0)}</small></span>
            <span class="barra-valor baja">${pesos(m.cambio, 0)}</span>
          </div>`).join('')}</div>` : '<p class="vacio-bloque">Nada cayó todavía.</p>'}
      </section>
    </div>

    ${t.semana.length > 1 ? `<section class="bloque">
      <h3 class="titulo-bloque">Tus mejores días <span class="sub">venta promedio</span></h3>
      <div class="barras">${t.semana.map((s) => `
        <div class="barra-fila">
          <span class="barra-nombre">${s.nombre[0].toUpperCase()}${s.nombre.slice(1)}<small>${s.dias} ${s.dias === 1 ? 'día medido' : 'días medidos'}</small></span>
          <span class="barra-valor">${pesos(s.promedio, 0)}</span>
          <span class="barra-pista" style="width:${(s.promedio / t.semana[0].promedio * 100).toFixed(1)}%"></span>
        </div>`).join('')}</div>
    </section>` : ''}`;
}

/* ─────────────────────────── Render: gastos fijos ─────────────────────────── */

function pintarGastos() {
  const g = gastos();

  $('#lista-gastos').innerHTML = g.partidas.length
    ? g.partidas.map((p, i) => `<div class="partida">
        <input type="text" class="partida-nombre" data-partida-nombre="${i}"
          value="${esc(p.nombre)}" placeholder="Concepto">
        <input type="number" step="1" min="0" class="partida-monto" data-partida-monto="${i}"
          value="${p.monto || ''}" placeholder="0">
        <button class="borrar-ficha" data-borrar-partida="${i}" title="Quitar partida">×</button>
      </div>`).join('')
    : '<p class="vacio-bloque">Sin partidas. Agrega al menos una para calcular tu punto de equilibrio.</p>';

  const total = totalGastosFijos();
  $('#partidas-total').innerHTML = total
    ? `Total <b>${pesos(total, 0)}</b> al mes · <b>${pesos(total / (Number(g.diasAbierto) || 1), 0)}</b> por día abierto`
    : '';

  $('#dias-abierto').value = g.diasAbierto ?? '';
  $$('.atajo[data-poner-dias]').forEach((b) => {
    b.classList.toggle('activo', Number(b.dataset.ponerDias) === Number(g.diasAbierto));
  });
  $('#margen-objetivo').value = Math.round((estado.margenObjetivo ?? 0.25) * 100);

  const pe = puntoEquilibrio();
  const caja = $('#resumen-equilibrio');

  if (!pe.listo) {
    const falta = !pe.fijos ? 'Captura tus gastos fijos'
      : !pe.dias ? 'Dime cuántos días abres al mes'
        : 'Carga al menos un día de ventas para medir tu margen';
    caja.innerHTML = `<p class="etiqueta">Punto de equilibrio</p>
      <p class="equilibrio-vacio">${falta} y aquí te digo cuánto necesitas vender al día.</p>`;
    return;
  }

  caja.innerHTML = `
    <p class="etiqueta">Necesitas vender</p>
    <p class="equilibrio-cifra">${pesos(pe.diario, 0)}<small>al día</small></p>
    <p class="equilibrio-mes">${pesos(pe.mensual, 0)} al mes · ${pe.dias} días abiertos</p>
    <div class="equilibrio-cuentas">
      <div class="desglose-fila"><span>Gastos fijos al mes</span><span>${pesos(pe.fijos, 0)}</span></div>
      <div class="desglose-fila"><span>Tu margen real medido</span><span>${pct(pe.margen, 1)}</span></div>
      <div class="desglose-fila tenue"><span>Medido sobre</span><span>${pe.diasMedidos} ${pe.diasMedidos === 1 ? 'día' : 'días'}</span></div>
    </div>
    <p class="equilibrio-nota">
      Cada peso que vendes deja ${pct(pe.margen, 0)} para pagar la renta.
      Por eso necesitas ${pesos(pe.mensual, 0)} de venta para cubrir ${pesos(pe.fijos, 0)} de gastos.
      ${pe.cobertura < 0.9 ? `<br><br><b>Ojo:</b> solo el ${pct(pe.cobertura, 0)} de tu venta está costeada,
      así que el margen — y esta meta — todavía pueden moverse.` : ''}
    </p>`;
}

function pintar() {
  pintarDia(); pintarProductos(); pintarCatalogo(); pintarHistorico();
  pintarSenales(); pintarGastos();
}

function irA(vista) {
  $$('.pestana').forEach((b) => b.classList.toggle('activa', b.dataset.vista === vista));
  $$('.vista').forEach((v) => v.classList.toggle('activa', v.id === `vista-${vista}`));
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // En celular la barra de pestañas no cabe entera: trae la activa a la vista.
  const activa = $(`.pestana[data-vista="${vista}"]`);
  if (activa) activa.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

/* ─────────────────────────── Carga de archivos ─────────────────────────── */

function recibirCSV(archivo) {
  const lector = new FileReader();
  lector.onload = () => {
    try {
      const porDia = importarPolotab(String(lector.result));
      const nuevos = Object.keys(porDia).sort();
      Object.assign(estado.dias, porDia);
      estado.diaActivo = nuevos[nuevos.length - 1];
      pintar(); irA('dia');
      brindis('Guardando…');
      DB.reemplazarDias(porDia).then(() => {
        brindis(nuevos.length === 1
          ? `Listo: ${fechaLarga(nuevos[0])}`
          : `Listo: ${nuevos.length} días cargados`);
      }).catch(() => {
        brindis('Se cargó, pero no se pudo guardar. Exporta un respaldo desde el menú ···');
      });
    } catch (e) {
      brindis(e.message);
    }
  };
  lector.onerror = () => brindis('No pude leer el archivo.');
  lector.readAsText(archivo, 'UTF-8');
}

function exportarRespaldo() {
  const respaldo = { dias: estado.dias };
  for (const k of AJUSTES) respaldo[k] = estado[k];
  const blob = new Blob([JSON.stringify(respaldo, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dossis-books-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  brindis('Respaldo descargado');
}

/* ─────────────────────────── Eventos ─────────────────────────── */

$('#pestanas').addEventListener('click', (e) => {
  const b = e.target.closest('.pestana');
  if (b) irA(b.dataset.vista);
});

$('#btn-cargar').addEventListener('click', () => $('#archivo').click());
$('#btn-cargar-2').addEventListener('click', () => $('#archivo').click());
$('#archivo').addEventListener('change', (e) => {
  if (e.target.files[0]) recibirCSV(e.target.files[0]);
  e.target.value = '';
});

const zona = $('#zona-soltar');
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault(); zona.classList.add('encima');
}));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
  e.preventDefault();
  if (ev === 'drop' || e.relatedTarget === null) zona.classList.remove('encima');
}));
document.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files[0];
  if (f) recibirCSV(f);
});

// Menú ···
$('#btn-mas').addEventListener('click', (e) => {
  e.stopPropagation();
  $('#desplegable').hidden = !$('#desplegable').hidden;
});
document.addEventListener('click', () => { $('#desplegable').hidden = true; });
$('#desplegable').addEventListener('click', (e) => {
  const acc = e.target.dataset.accion;
  if (acc === 'exportar') exportarRespaldo();
  if (acc === 'importar') $('#archivo-respaldo').click();
  if (acc === 'salir') cerrarSesion();
  if (acc === 'borrar' && confirm('¿Borrar todos los días y costos capturados? No se puede deshacer.')) {
    if (!DB.demo) localStorage.removeItem(LLAVE);
    DB.borrarTodo()
      .then(() => {
        Object.assign(estado, {
          dias: {}, costosManuales: {}, costosModificadores: {},
          costosReceta: {}, lecheTabla: {}, diaActivo: null,
        });
        sembrarBase(); pintar(); brindis('Todo borrado');
      })
      .catch(() => brindis('No se pudo borrar. Revisa tu conexión.'));
  }
});
$('#archivo-respaldo').addEventListener('change', (e) => {
  const f = e.target.files[0];
  if (!f) return;
  const lector = new FileReader();
  lector.onload = () => {
    try {
      const g = JSON.parse(String(lector.result));
      if (!esObjeto(g) || !esObjeto(g.dias)) throw new Error('sin días');
      estado.dias = limpiarDias(g.dias);
      // Los respaldos viejos no traen todos los ajustes: lo que falte se queda como está.
      Object.assign(estado, limpiarAjustes(g));
      const d = Object.keys(estado.dias).sort();
      estado.diaActivo = d[d.length - 1] || null;
      sembrarBase(); pintar();
      Promise.all([guardarYa(), DB.reemplazarDias(estado.dias)])
        .then(() => brindis('Respaldo restaurado'))
        .catch(() => brindis('Se restauró en pantalla, pero no se pudo guardar.'));
    } catch (err) { brindis('Ese archivo no es un respaldo válido.'); }
  };
  lector.readAsText(f, 'UTF-8');
  e.target.value = '';
});

// Ordenar tabla de productos
$('#tabla-productos thead').addEventListener('click', (e) => {
  const th = e.target.closest('th.orden');
  if (!th) return;
  const col = th.dataset.col;
  estado.orden = { col, asc: estado.orden.col === col ? !estado.orden.asc : col === 'nombre' };
  pintarProductos();
});

// Filtros de categoría
$('#filtros-menu').addEventListener('click', (e) => {
  const b = e.target.closest('.filtro');
  if (!b) return;
  estado.filtroMenu = b.dataset.menu;
  pintarProductos();
});

// Captura de costos
document.addEventListener('change', (e) => {
  const t = e.target;

  // Gastos fijos
  if (t.dataset.partidaNombre !== undefined) {
    gastos().partidas[t.dataset.partidaNombre].nombre = t.value;
    guardar(); pintarGastos(); return;
  }
  if (t.dataset.partidaMonto !== undefined) {
    gastos().partidas[t.dataset.partidaMonto].monto = t.value === '' ? 0 : Number(t.value);
    guardar(); pintar(); brindis('Gastos actualizados'); return;
  }
  if (t.dataset.diasAbierto !== undefined) {
    // Vaciar el campo NO debe volverlo 1: eso haría que los gastos del mes
    // entero se presenten como si fueran de un solo día.
    const n = Number(t.value);
    if (!t.value.trim() || !Number.isFinite(n) || n < 1) { pintarGastos(); return; }
    gastos().diasAbierto = Math.min(31, Math.round(n));
    guardar(); pintar(); brindis('Gastos actualizados'); return;
  }
  if (t.dataset.margenObjetivo !== undefined) {
    const n = Number(t.value);
    if (!t.value.trim() || !Number.isFinite(n) || n < 1) { pintarGastos(); return; }
    estado.margenObjetivo = Math.min(0.99, n / 100);
    guardar(); pintar(); brindis('Margen objetivo actualizado'); return;
  }
  if (t.dataset.costoLeche !== undefined) {
    const tipo = t.dataset.costoLeche;
    const v2 = Math.max(0, Number(t.value) || 0);
    estado.costoLeche = { ...estado.costoLeche };
    // Vaciar el campo devuelve al precio del Excel.
    if (v2 > 0) estado.costoLeche[tipo] = v2;
    else delete estado.costoLeche[tipo];
    guardar(); pintar(); brindis(`Leche ${ETIQUETA_LECHE[tipo].toLowerCase()} actualizada`); return;
  }

  // La leche de la tabla de recetas es solo para consultar: no toca el margen del día.
  if (t.dataset.lecheReceta !== undefined) {
    estado.lecheTabla[t.dataset.lecheReceta] = t.value;
    guardar(); pintarCatalogo();
    return;
  }

  const v = t.value === '' ? null : Number(t.value);

  if (t.dataset.costoManual !== undefined) {
    // Capturarle costo a algo que habías borrado lo trae de vuelta.
    delete estado.ocultos[t.dataset.costoManual];
    if (v == null) delete estado.costosManuales[t.dataset.costoManual];
    else estado.costosManuales[t.dataset.costoManual] = v;
  } else if (t.dataset.costoMod !== undefined) {
    delete estado.ocultos[t.dataset.costoMod];
    if (v == null) delete estado.costosModificadores[t.dataset.costoMod];
    else estado.costosModificadores[t.dataset.costoMod] = v;
  } else if (t.dataset.jarabe !== undefined) {
    estado.jarabe[t.dataset.jarabe] = v ?? 0;
  } else if (t.dataset.costoReceta !== undefined) {
    // Vaciar el campo devuelve la receta al costo del Excel.
    if (v == null) delete estado.costosReceta[t.dataset.costoReceta];
    else estado.costosReceta[t.dataset.costoReceta] = v;
  } else if (t.dataset.mlReceta !== undefined) {
    // Vaciar el campo devuelve a los ml del Excel.
    if (v == null) delete estado.mlLeche[t.dataset.mlReceta];
    else estado.mlLeche[t.dataset.mlReceta] = Math.max(0, v);
    guardar(); pintar(); brindis('Mililitros actualizados');
    return;
  } else if (t.dataset.precioReceta !== undefined) {
    // Vaciar devuelve al precio del menú.
    if (v == null) delete estado.preciosReceta[t.dataset.precioReceta];
    else estado.preciosReceta[t.dataset.precioReceta] = v;
    guardar(); pintar(); brindis('Precio actualizado');
    return;
  } else if (t.dataset.precioManual !== undefined) {
    if (v == null) delete estado.preciosManuales[t.dataset.precioManual];
    else estado.preciosManuales[t.dataset.precioManual] = v;
    guardar(); pintar(); brindis('Precio actualizado');
    return;
  } else return;

  guardar(); pintar(); brindis('Costo actualizado');
});

// Enlaces internos
document.addEventListener('click', (e) => {
  const sug = e.target.closest('[data-sugerir]');
  if (sug) {
    estado.costosManuales[sug.dataset.sugerir] = Number(sug.dataset.valor);
    guardar(); pintar(); brindis('Costo aplicado');
    return;
  }

  const sw = e.target.closest('[data-incluye]');
  if (sw) {
    alternarIncluye(sw.dataset.incluye, sw.dataset.cual);
    const puesto = yaIncluyeDe(sw.dataset.incluye)[sw.dataset.cual];
    guardar(); pintar();
    brindis(puesto
      ? `Ese costo ya trae ${sw.dataset.cual === 'iva' ? 'IVA' : 'comisión'}: no se vuelve a sumar`
      : `Se le vuelve a sumar ${sw.dataset.cual === 'iva' ? 'el IVA' : 'la comisión'}`);
    return;
  }

  const atajoDias = e.target.closest('[data-poner-dias]');
  if (atajoDias) {
    gastos().diasAbierto = Number(atajoDias.dataset.ponerDias);
    guardar(); pintar(); brindis('Gastos actualizados');
    return;
  }

  if (e.target.closest('[data-agregar-partida]')) {
    gastos().partidas.push({ nombre: '', monto: 0 });
    guardar(); pintarGastos();
    const campos = $$('#lista-gastos .partida-nombre');
    if (campos.length) campos[campos.length - 1].focus();
    return;
  }

  const quitarPartida = e.target.closest('[data-borrar-partida]');
  if (quitarPartida) {
    gastos().partidas.splice(Number(quitarPartida.dataset.borrarPartida), 1);
    guardar(); pintar(); brindis('Partida quitada');
    return;
  }

  const ocultar1 = e.target.closest('[data-ocultar]');
  if (ocultar1) {
    ocultar(ocultar1.dataset.ocultar);
    guardar(); pintar(); brindis('Quitado del catálogo');
    return;
  }

  if (e.target.closest('[data-restaurar]')) {
    restaurarOcultos();
    guardar(); pintar(); brindis('Restaurados');
    return;
  }

  const revLeche = e.target.closest('[data-revertir-leche]');
  if (revLeche) {
    estado.costoLeche = { ...estado.costoLeche };
    delete estado.costoLeche[revLeche.dataset.revertirLeche];
    guardar(); pintar(); brindis('Volvió al precio del Excel');
    return;
  }

  const rev = e.target.closest('[data-revertir]');
  if (rev) {
    delete estado.costosReceta[rev.dataset.revertir];
    delete estado.preciosReceta[rev.dataset.revertir];
    delete estado.mlLeche[rev.dataset.revertir];
    estado.yaIncluye = { ...estado.yaIncluye };
    delete estado.yaIncluye[rev.dataset.revertir];
    guardar(); pintar(); brindis('Volvió al Excel y al menú');
    return;
  }

  const irVista = e.target.closest('[data-ir]');
  if (irVista) { irA(irVista.dataset.ir); return; }

  const borrar = e.target.closest('[data-borrar-dia]');
  if (borrar) {
    const iso = borrar.dataset.borrarDia;
    if (!confirm(`¿Quitar ${fechaLarga(iso)}?`)) return;
    delete estado.dias[iso];
    if (estado.diaActivo === iso) {
      const d = Object.keys(estado.dias).sort();
      estado.diaActivo = d[d.length - 1] || null;
    }
    pintar();
    DB.borrarDia(iso)
      .then(() => brindis('Día eliminado'))
      .catch(() => brindis('No se pudo borrar de la base. Recarga la página.'));
    return;
  }

  const irDia = e.target.closest('[data-ir-dia]');
  if (irDia) { estado.diaActivo = irDia.dataset.irDia; pintar(); irA('dia'); }
});

/* ─────────────────────────── Sesión ─────────────────────────── */

/** Muestra la pantalla de acceso y se resuelve cuando entras. */
function pedirSesion() {
  return new Promise((listo) => {
    const velo = $('#cargando');
    velo.innerHTML = `
      <form class="acceso" id="form-acceso">
        <p class="cargando-titulo">Dossis Books</p>
        <p class="cargando-detalle">Inicia sesión para ver tus números</p>
        <label class="acceso-campo">
          <span>Correo</span>
          <input type="email" id="acceso-correo" autocomplete="username" required>
        </label>
        <label class="acceso-campo">
          <span>Contraseña</span>
          <input type="password" id="acceso-clave" autocomplete="current-password" required>
        </label>
        <button class="btn btn-solido" type="submit" id="acceso-btn">Entrar</button>
        <p class="acceso-error" id="acceso-error" hidden></p>
        <a class="acceso-demo" href="?demo">Ver demo con datos ficticios</a>
      </form>`;

    const form = $('#form-acceso');
    const err = $('#acceso-error');
    const btn = $('#acceso-btn');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      btn.disabled = true;
      btn.textContent = 'Entrando…';

      const { error } = await SB.auth.signInWithPassword({
        email: $('#acceso-correo').value.trim(),
        password: $('#acceso-clave').value,
      });

      if (error) {
        err.textContent = /invalid login/i.test(error.message)
          ? 'Correo o contraseña incorrectos.'
          : error.message;
        err.hidden = false;
        btn.disabled = false;
        btn.textContent = 'Entrar';
        return;
      }

      velo.innerHTML = `<div class="cargando-caja">
        <p class="cargando-titulo">Dossis Books</p>
        <p class="cargando-detalle">Trayendo tus datos…</p>
      </div>`;
      listo();
    });

    $('#acceso-correo').focus();
  });
}

async function cerrarSesion() {
  if (SB) await SB.auth.signOut();
  location.reload();
}

/* ─────────────────────────── Arranque ─────────────────────────── */

(async () => {
  const velo = $('#cargando');
  $('#aviso-demo').hidden = !DB.demo;
  $('#nota-guardado').textContent = DB.nube
    ? 'Las ventas se guardan en tu base de datos, detrás de tu cuenta.'
    : DB.demo ? 'En la demo nada se guarda: al recargar vuelve a empezar.'
      : 'Todo se queda en este navegador. Nada se sube a internet.';
  try {
    // Con base en la nube hay que tener sesión antes de pedir nada.
    if (DB.nube) {
      const { data } = await SB.auth.getSession();
      if (!data.session) await pedirSesion();
      $('#btn-salir').hidden = false;
    }

    const leido = await cargar();

    // La primera vez con base en la nube, sube lo que ya estaba en este navegador.
    if (DB.nube && leido.vacia) {
      const migro = await migrarDesdeNavegador();
      if (migro) {
        await cargar();
        brindis('Subí a la nube lo que tenías guardado aquí');
      }
    }

    const dias = Object.keys(estado.dias).sort();
    estado.diaActivo = dias[dias.length - 1] || null;
    pintar();
  } catch (e) {
    if (velo) {
      velo.innerHTML = `<div class="cargando-caja">
        <p class="cargando-titulo">No pude conectar con la base</p>
        <p class="cargando-detalle">${esc(e.message)}</p>
        <button class="btn btn-solido" onclick="location.reload()">Reintentar</button>
      </div>`;
    }
    return;
  }
  if (velo) velo.remove();
})();
