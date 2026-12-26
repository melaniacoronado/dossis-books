/* ═══════════════════════════════════════════════════════════════════
   Dossis Books · storage
   ═══════════════════════════════════════════════════════════════════ */

const LLAVE = 'dossis.margen.v1';

// Supabase client, for the login. Set by almacenSupabase().
let SB = null;

/* ── Storage ──────────────────────────────────────────────────────────
   Several implementations behind one interface. With Supabase credentials it
   uses the cloud; without them, the browser. That way the app keeps
   working even if the database isn't configured.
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

  // One sales row in the database -> the 9 fields the app uses.
  const aFila = (v) => [v.fecha, v.hora || '', v.folio || '', v.item || '',
    v.tamano || '', v.modificadores || '', v.menu || '', Number(v.cantidad) || 0, Number(v.total) || 0];

  return {
    nube: true,
    async leerTodo() {
      // Supabase returns at most 1000 rows per query and doesn't say if any are
      // missing, so sales are requested in pages until one comes back empty.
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

    // Uploading a CSV replaces those whole days: re-uploading never duplicates.
    async reemplazarDias(porDia) {
      const fechas = Object.keys(porDia);
      if (!fechas.length) return;

      // One transaction in the database: either the new day is stored whole or
      // the previous one stays. An interrupted upload can't lose sales.
      const r = await sb.rpc('reemplazar_dias', { p_perfil: perfil, p_dias: porDia });
      if (!r.error || r.error.code !== 'PGRST202') { revisar(r); return; }

      // PGRST202: the function isn't in this database yet (see esquema.sql).
      // Falls back to separate steps, which are not atomic.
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
      // Supabase chokes on very large batches, so rows go 500 at a time.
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

/** Fictional data in memory: never reads or writes the database or the browser. */
function almacenDemo() {
  const nada = async () => {};
  return {
    nube: false,
    demo: true,
    async leerTodo() { return window.crearDemo(); },
    guardarAjustes: nada, reemplazarDias: nada, borrarDia: nada, borrarTodo: nada,
  };
}
