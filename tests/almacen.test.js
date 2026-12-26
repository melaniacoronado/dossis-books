const test = require('node:test');
const assert = require('node:assert/strict');
const cargar = require('./cargar');

/** Stand-in for the Supabase client: records calls and caps reads at 1000 rows. */
function baseFalsa({ filas = [], rpc = { error: null } } = {}) {
  const llamadas = [];
  const from = (tabla) => {
    let accion = 'select', desde = 0, hasta = 999;
    const q = {
      select: () => q, eq: () => q, in: () => q, order: () => q,
      range: (a, b) => { desde = a; hasta = b; return q; },
      delete: () => { accion = 'delete'; return q; },
      insert: (x) => { accion = 'insert'; q.n = x.length; return q; },
      then: (ok) => {
        llamadas.push(q.n ? `${accion} ${tabla} ${q.n}` : `${accion} ${tabla}`);
        const data = accion === 'select' && tabla === 'ventas'
          ? filas.slice(desde, Math.min(hasta + 1, desde + 1000)) : [];
        ok({ data, error: null });
      },
    };
    return q;
  };
  const cliente = { from, rpc: async (f, args) => { llamadas.push(`rpc ${f}`); cliente.args = args; return rpc; } };
  const { almacenSupabase } = cargar({ supabase: { createClient: () => cliente } },
    ['almacen.js'], ['almacenSupabase']);
  return { db: almacenSupabase({ perfil: 'test' }), llamadas, cliente };
}

const DIAS = { '2026-08-03': [['2026-08-03', '', '1', 'Latte', '', '', '', 1, 74]] };

test('re-uploading a day is a single database call', async () => {
  const { db, llamadas, cliente } = baseFalsa();
  await db.reemplazarDias(DIAS);
  assert.deepEqual(llamadas, ['rpc reemplazar_dias']);
  assert.deepEqual(cliente.args, { p_perfil: 'test', p_dias: DIAS });
});

test('a failed upload is reported and deletes nothing', async () => {
  const { db, llamadas } = baseFalsa({ rpc: { error: { code: '23502', message: 'boom' } } });
  await assert.rejects(db.reemplazarDias(DIAS), /boom/);
  assert.deepEqual(llamadas, ['rpc reemplazar_dias']);
});

test('a database without the function still accepts uploads', async () => {
  const { db, llamadas } = baseFalsa({ rpc: { error: { code: 'PGRST202', message: 'not found' } } });
  await db.reemplazarDias(DIAS);
  assert.deepEqual(llamadas, ['rpc reemplazar_dias', 'delete ventas', 'insert ventas 1']);
});

test('sales are read past the 1000-row limit', async () => {
  const filas = Array.from({ length: 2350 }, (_, i) => ({
    fecha: `2026-08-${String(1 + Math.floor(i / 150)).padStart(2, '0')}`, item: 'Latte', cantidad: 1, total: 1,
  }));
  const { dias } = await baseFalsa({ filas }).db.leerTodo();
  assert.equal(Object.values(dias).flat().length, 2350);
});

test('browser storage replaces only the uploaded days', async () => {
  const datos = new Map();
  const localStorage = {
    getItem: (k) => datos.get(k) ?? null, setItem: (k, v) => datos.set(k, v), removeItem: (k) => datos.delete(k),
  };
  const db = cargar({}, ['almacen.js'], ['almacenNavegador'], { localStorage }).almacenNavegador();
  await db.reemplazarDias({ '2026-08-03': ['a'], '2026-08-04': ['b'] });
  await db.reemplazarDias({ '2026-08-04': ['c'] });
  assert.deepEqual((await db.leerTodo()).dias, { '2026-08-03': ['a'], '2026-08-04': ['c'] });
});
