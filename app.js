/* ═══════════════════════════════════════════════════════════════════
   Dossis Books · daily margin
   Matches the Polotab sales report against the cost spreadsheet.
   ═══════════════════════════════════════════════════════════════════ */

/* ─────────────────────────── Utilities ─────────────────────────── */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/** Text from files or the database, made safe for innerHTML. */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function brindis(texto) {
  const el = $('#brindis');
  el.textContent = texto;
  el.hidden = false;
  clearTimeout(brindis._t);
  brindis._t = setTimeout(() => { el.hidden = true; }, 2800);
}

/* ─────────────────────────── Persistence ─────────────────────────── */

// Starting point when expenses were never configured. All zero, so it reads as
// a form to fill in rather than a made-up figure.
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

const MODO_DEMO = new URLSearchParams(location.search).has('demo');
const cfgSupabase = window.CONFIG_SUPABASE;
const DB = MODO_DEMO ? almacenDemo() : (cfgSupabase && cfgSupabase.url && cfgSupabase.anonKey && window.supabase)
  ? almacenSupabase(cfgSupabase)
  : almacenNavegador();

/* ── Saving ─────────────────────────────────────────────────────── */

let pendienteGuardar = null;

/** Saves the settings. Groups consecutive changes into a single write. */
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

/** Waits for any pending save to finish. */
async function guardarYa() {
  clearTimeout(pendienteGuardar);
  const parcial = {};
  for (const k of AJUSTES) parcial[k] = estado[k];
  try { await DB.guardarAjustes(parcial); } catch (e) { /* already reported */ }
}

/** Removes a product or modifier from the catalog. It can be restored. */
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
    // Seeded only the first time. If it was configured and then emptied,
    // it stays empty.
    gastosFijos: g.gastosFijos || JSON.parse(JSON.stringify(GASTOS_INICIALES)),
    margenObjetivo: g.margenObjetivo ?? 0.25,
    // 'costoLecheCoco' was a standalone field in the first version.
    costoLeche: g.costoLeche
      || (coco > 0 ? { coco } : {}),
    mlLeche: g.mlLeche || {},
    yaIncluye: g.yaIncluye || {},
  });

  sembrarBase();
  return leido;
}

/** If the cloud is empty and this browser holds older data, uploads it. */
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

/* ─────────────────────────── Render: day ─────────────────────────── */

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

  // Coverage notice
  const aviso = $('#aviso-cobertura');
  const faltan = a.pendientes.length;
  if (faltan || a.modsFaltantes.length) {
    const partes = [];
    if (faltan) partes.push(`<strong>${faltan} producto${faltan > 1 ? 's' : ''}</strong> por ${pesos(a.venta - a.ventaCosteada, 0)} sin costo`);
    if (a.modsFaltantes.length) partes.push(`<strong>${a.modsFaltantes.length} modificador${a.modsFaltantes.length > 1 ? 'es' : ''}</strong> sin definir`);
    aviso.innerHTML = `${partes.join(' y ')}. Quedan fuera del margen hasta que los captures en <a data-ir="catalogo">Catálogo</a>.`;
    aviso.hidden = false;
  } else aviso.hidden = true;

  // Did the day bring in enough to pay the fixed costs?
  const pe = puntoEquilibrio();
  const bloque = $('#bloque-equilibrio');
  bloque.hidden = !pe.listo;
  if (pe.listo) {
    const avance = a.venta / pe.diario;
    const falta = pe.diario - a.venta;
    const cubierto = falta <= 0;
    // How much of the day's fixed costs the sales paid for.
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

  // Bars per category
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

  // Product ranking
  const top = [...a.porProducto].sort((x, y) => y.utilidad - x.utilidad).slice(0, 8);
  $('#ranking-productos').innerHTML = top.map((p) => `
    <li>
      <div class="ranking-nombre">${esc(p.etiqueta)}<small>${p.cantidad} pz · ${pesos(p.venta, 0)}</small></div>
      <div class="ranking-valor">${pesos(p.utilidad, 0)}<small>${p.margen == null ? '' : pct(p.margen, 0)}</small></div>
    </li>`).join('') || '<p class="vacio-bloque">Sin datos</p>';

  // Columns per hour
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

/* ─────────────────────────── Render: products ─────────────────────────── */

function pintarProductos() {
  const iso = estado.diaActivo;
  const cuerpo = $('#tabla-productos tbody');
  if (!iso) { cuerpo.innerHTML = '<tr><td colspan="6" class="vacio-bloque">Carga primero la venta de un día.</td></tr>'; return; }

  const a = analizar(iso);
  const menus = ['todos', ...new Set(a.lineas.map((l) => l.menu).filter(Boolean))];
  $('#filtros-menu').innerHTML = menus.map((m) =>
    `<button class="filtro${estado.filtroMenu === m ? ' activo' : ''}" data-menu="${esc(m)}">${m === 'todos' ? 'Todo' : esc(m)}</button>`).join('');

  // Regroups by product, keeping category and status.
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

/* ─────────────────────────── Render: catalog ─────────────────────────── */

function fichaCosto(clave, nombre, meta, valor, precio, pendiente, sugerencia, origenPrecio, precioLista) {
  // Costs flagged as already including VAT or commission don't get them again.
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

  // Pending items for the active day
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

  // Manual costs already entered. If the product sold on the active day, its
  // price is borrowed to show commission and margin.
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
  // If it didn't sell today: the menu first, then the spreadsheet.
  const preciosExcel = new Map(
    Object.entries(CAT.pan).filter(([, d]) => d.precio).map(([n, d]) => [normalizar(n), d.precio]));

  $('#lista-manuales').innerHTML = manuales.length
    ? `<div class="fichas">${manuales.map(([k, v]) => {
      const d = precios.get(k);
      const precioReal = d && d.cantidad ? d.venta / d.cantidad : null;
      const deMenu = precioMenu(k, '');
      const propio = estado.preciosManuales[k];
      // The list price is the suggestion; one entered by hand wins.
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

  // What was removed from the catalog, in case of second thoughts.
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

  // Price per liter of each milk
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

  // Modifiers. Milk is no longer here: it's charged per ml, not as a flat extra.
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

  // Spreadsheet recipes
  $('#nombre-fuente').textContent = CAT.fuente;
  $('#vigencia-menu').textContent = MENU.vigencia;
  $('#tabla-recetas tbody').innerHTML = CAT.recetas
    .slice().sort((x, y) => x.nombre.localeCompare(y.nombre, 'es'))
    .map((r) => {
      const leches = lechesDe(r);
      const conLeche = Object.keys(leches).length > 0;
      let sel = estado.lecheTabla[r.nombre] || LECHE_PREDETERMINADA;
      // If coconut is selected but has no price per liter yet, fall back to the base.
      if (conLeche && leches[sel] == null) sel = LECHE_PREDETERMINADA;
      const propio = estado.costosReceta[r.nombre];
      const mlPropio = estado.mlLeche[r.nombre];
      const base = propio ?? r.insumos;
      const insumos = conLeche ? base + leches[sel] : base;
      // Same order as the spreadsheet: commission joins the gross, then VAT on it all.
      // Price: the manual one first, then the menu's, and the spreadsheet's last.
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

/* ─────────────────────────── Render: history ─────────────────────────── */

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

/* ─────────────────────────── Navigation ─────────────────────────── */

/* ─────────────────────────── Render: alerts and trends ─────────────────────────── */

const ETIQUETA_NIVEL = { alto: 'Atender', medio: 'Revisar', bajo: 'Menor' };

function pintarSenales() {
  const lista = alertas();

  // Red dot on the tab when something is serious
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

  // ── Trends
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
  // A tiny change is noise, not a trend: it's painted neutral.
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

/* ─────────────────────────── Render: fixed costs ─────────────────────────── */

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

  // On phones the tab bar doesn't fit: scroll the active one into view.
  const activa = $(`.pestana[data-vista="${vista}"]`);
  if (activa) activa.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
}

/* ─────────────────────────── File loading ─────────────────────────── */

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

/* ─────────────────────────── Events ─────────────────────────── */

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

// ··· menu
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
      // Older backups don't carry every setting: whatever is missing stays as is.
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

// Sort the product table
$('#tabla-productos thead').addEventListener('click', (e) => {
  const th = e.target.closest('th.orden');
  if (!th) return;
  const col = th.dataset.col;
  estado.orden = { col, asc: estado.orden.col === col ? !estado.orden.asc : col === 'nombre' };
  pintarProductos();
});

// Category filters
$('#filtros-menu').addEventListener('click', (e) => {
  const b = e.target.closest('.filtro');
  if (!b) return;
  estado.filtroMenu = b.dataset.menu;
  pintarProductos();
});

// Cost entry
document.addEventListener('change', (e) => {
  const t = e.target;

  // Fixed costs
  if (t.dataset.partidaNombre !== undefined) {
    gastos().partidas[t.dataset.partidaNombre].nombre = t.value;
    guardar(); pintarGastos(); return;
  }
  if (t.dataset.partidaMonto !== undefined) {
    gastos().partidas[t.dataset.partidaMonto].monto = t.value === '' ? 0 : Number(t.value);
    guardar(); pintar(); brindis('Gastos actualizados'); return;
  }
  if (t.dataset.diasAbierto !== undefined) {
    // Clearing the field must NOT turn it into 1: a whole month of expenses
    // would then be shown as if it belonged to a single day.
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
    // Clearing the field goes back to the spreadsheet price.
    if (v2 > 0) estado.costoLeche[tipo] = v2;
    else delete estado.costoLeche[tipo];
    guardar(); pintar(); brindis(`Leche ${ETIQUETA_LECHE[tipo].toLowerCase()} actualizada`); return;
  }

  // The milk in the recipe table is for reference only: it doesn't affect the day.
  if (t.dataset.lecheReceta !== undefined) {
    estado.lecheTabla[t.dataset.lecheReceta] = t.value;
    guardar(); pintarCatalogo();
    return;
  }

  const v = t.value === '' ? null : Number(t.value);

  if (t.dataset.costoManual !== undefined) {
    // Entering a cost for something that was removed brings it back.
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
    // Clearing the field returns the recipe to the spreadsheet cost.
    if (v == null) delete estado.costosReceta[t.dataset.costoReceta];
    else estado.costosReceta[t.dataset.costoReceta] = v;
  } else if (t.dataset.mlReceta !== undefined) {
    // Clearing the field goes back to the spreadsheet's ml.
    if (v == null) delete estado.mlLeche[t.dataset.mlReceta];
    else estado.mlLeche[t.dataset.mlReceta] = Math.max(0, v);
    guardar(); pintar(); brindis('Mililitros actualizados');
    return;
  } else if (t.dataset.precioReceta !== undefined) {
    // Clearing goes back to the menu price.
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

// Internal links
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

/* ─────────────────────────── Session ─────────────────────────── */

/** Shows the login screen and resolves once signed in. */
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

/* ─────────────────────────── Startup ─────────────────────────── */

(async () => {
  const velo = $('#cargando');
  $('#aviso-demo').hidden = !DB.demo;
  $('#nota-guardado').textContent = DB.nube
    ? 'Las ventas se guardan en tu base de datos, detrás de tu cuenta.'
    : DB.demo ? 'En la demo nada se guarda: al recargar vuelve a empezar.'
      : 'Todo se queda en este navegador. Nada se sube a internet.';
  try {
    // With a cloud database, a session is needed before requesting anything.
    if (DB.nube) {
      const { data } = await SB.auth.getSession();
      if (!data.session) await pedirSesion();
      $('#btn-salir').hidden = false;
    }

    const leido = await cargar();

    // First time with a cloud database: upload what this browser already had.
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
