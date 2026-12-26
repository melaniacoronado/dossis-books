const test = require('node:test');
const assert = require('node:assert/strict');
const cargar = require('./cargar');

// A small made-up catalog with round numbers, so every expected value can be
// worked out by hand and doesn't move when the real costs change.
const receta = (base, oz, frio, insumos, mlLeche) => ({
  nombre: `${frio ? 'ICED ' : ''}${base} ${oz}`, base, oz, frio, variante: '', insumos, mlLeche,
});
const CATALOGO = {
  iva: 0.16,
  comision: 0.025,
  recetas: [
    receta('LATTE', 12, false, 8, 300),
    receta('LATTE', 16, false, 10, 400),
    receta('LATTE', 16, true, 12, 300),
    receta('ESPRESSO AMERICANO', 16, false, 6, 0),
  ],
  // Cost per ml: 20, 20, 30 and 40 pesos per liter.
  insumos: { 'LECHE E': 0.02, 'LECHE D': 0.02, 'LECHE AL': 0.03, 'LECHE AVENA': 0.04 },
  pan: { Brownie: { costo: 17, precio: 45 } },
};
const MENU = { bebidas: { LATTE: { 12: 80, 16: 100 } }, alimentos: {}, alias: {} };

const NOMBRES = ['estado', 'costear', 'analizar', 'alertas', 'tendencias', 'puntoEquilibrio',
  'importarPolotab', 'limpiarAjustes', 'limpiarDias', 'sembrarBase'];
const nuevo = () => cargar({ CATALOGO, MENU }, ['motor.js'], NOMBRES);

const DIA = '2026-08-03';
const venta = (item, { tam = '', mods = '', cant = 1, total = 100, hora = '9:00 a.m.', folio = '1', dia = DIA } = {}) =>
  [dia, hora, folio, item, tam, mods, 'Menu', cant, total];
const cerca = (real, esperado) =>
  assert.ok(Math.abs(real - esperado) < 0.005, `expected ${esperado}, got ${real}`);

test('cost adds ingredients, milk and commission, then VAT', () => {
  const l = nuevo().costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera' }));
  // (10 ingredients + 8 milk + 2.5 commission) × 1.16
  cerca(l.costo, 23.78);
  cerca(l.utilidad, 76.22);
  cerca(l.margen, 0.7622);
  assert.equal(l.estado, 'ok');
});

test('the milk on the ticket sets the cost', () => {
  const l = nuevo().costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche de avena' }));
  cerca(l.costo, (10 + 16 + 2.5) * 1.16);
});

test('a price per liter entered by hand overrides the spreadsheet', () => {
  const m = nuevo();
  m.estado.costoLeche = { entera: 30 };
  cerca(m.costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera' })).costo,
    (10 + 12 + 2.5) * 1.16);
});

test('a ticket without a milk uses the default and is marked approximate', () => {
  const l = nuevo().costear(venta('Latte', { tam: '16oz', mods: 'Caliente' }));
  cerca(l.costo, 23.78);
  assert.equal(l.estado, 'aprox');
});

test('coconut milk is approximate until its price is entered', () => {
  const m = nuevo();
  const fila = venta('Latte', { tam: '16oz', mods: 'Caliente; Leche de coco' });
  assert.equal(m.costear(fila).estado, 'aprox');
  m.estado.costoLeche = { coco: 60 };
  assert.equal(m.costear(fila).estado, 'ok');
  cerca(m.costear(fila).costo, (10 + 24 + 2.5) * 1.16);
});

test('hot and cold drinks use their own recipe', () => {
  const m = nuevo();
  assert.equal(m.costear(venta('Latte', { tam: '16oz', mods: 'Frio; Leche entera' })).receta, 'ICED LATTE 16');
  assert.equal(m.costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera' })).receta, 'LATTE 16');
});

test('a size without a recipe uses the closest one and says so', () => {
  const l = nuevo().costear(venta('Latte', { tam: '20oz', mods: 'Caliente; Leche entera' }));
  assert.equal(l.receta, 'LATTE 16');
  assert.match(l.notas.join(), /20 oz/);
});

test('flavored lattes are a base latte plus a syrup shot', () => {
  const l = nuevo().costear(venta('Vanilla Latte', { tam: '16oz', mods: 'Caliente; Leche entera' }));
  cerca(l.costo, (10 + 8 + 12.61 + 2.5) * 1.16);
});

test('repeated extras are charged as many times as they were ordered', () => {
  const l = nuevo().costear(venta('Espresso Americano', { tam: '16oz', mods: 'Caliente; Vainilla (2)' }));
  cerca(l.costo, (6 + 2 * 12.61 + 2.5) * 1.16);
});

test('quantity multiplies the cost, not the unit price', () => {
  const l = nuevo().costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera', cant: 3, total: 300 }));
  cerca(l.costo, 3 * 23.78);
  cerca(l.margen, 0.7622);
});

test('costs that already include VAT or commission are not taxed twice', () => {
  const m = nuevo();
  m.sembrarBase();
  const costo = () => m.costear(venta('Brownie', { total: 39 })).costo;
  cerca(costo(), 20.85);
  m.estado.yaIncluye = { BROWNIE: { iva: true, comision: false } };
  cerca(costo(), 18.13);
  m.estado.yaIncluye = { BROWNIE: { iva: true, comision: true } };
  cerca(costo(), 17);
});

test('a product without a cost never counts as pure profit', () => {
  const m = nuevo();
  m.estado.dias = { [DIA]: [
    venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera' }),
    venta('Mystery snack', { total: 300 }),
  ] };
  const a = m.analizar(DIA);
  assert.equal(a.venta, 400);
  assert.equal(a.ventaCosteada, 100);
  cerca(a.utilidad, 76.22);
  cerca(a.margen, 0.7622);
  cerca(a.cobertura, 0.25);
  assert.deepEqual(a.pendientes.map((p) => p.nombre), ['Mystery snack']);
});

test('a drink given away still costs money', () => {
  const l = nuevo().costear(venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera', total: 0 }));
  cerca(l.utilidad, -18 * 1.16);
  assert.equal(l.margen, null);
});

test('tickets are counted once and noon and midnight land on the right hour', () => {
  const m = nuevo();
  m.estado.dias = { [DIA]: [
    venta('Latte', { hora: '12:15 p.m.', folio: 'A' }),
    venta('Latte', { hora: '12:40 p.m.', folio: 'A' }),
    venta('Latte', { hora: '12:05 a.m.', folio: 'B' }),
    venta('Latte', { hora: '3:00 p.m.', folio: 'C' }),
  ] };
  const a = m.analizar(DIA);
  assert.equal(a.tickets, 3);
  assert.deepEqual(a.porHora.map((h) => h.hora), [0, 12, 15]);
});

test('break-even divides fixed costs by the measured margin', () => {
  const m = nuevo();
  m.estado.dias = { [DIA]: [venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera' })] };
  m.estado.gastosFijos = { partidas: [{ nombre: 'Rent', monto: 7622 }], diasAbierto: 25 };
  const pe = m.puntoEquilibrio();
  assert.equal(pe.listo, true);
  cerca(pe.mensual, 10000);
  cerca(pe.diario, 400);
});

test('break-even is not ready without sales or without expenses', () => {
  const m = nuevo();
  assert.equal(m.puntoEquilibrio().listo, false);
  m.estado.gastosFijos = { partidas: [{ nombre: 'Rent', monto: 100 }], diasAbierto: 25 };
  assert.equal(m.puntoEquilibrio().listo, false);
});

test('alerts flag charges below the list price', () => {
  const m = nuevo();
  m.estado.dias = { [DIA]: [venta('Latte', { tam: '16oz', mods: 'Caliente; Leche entera', total: 90 })] };
  const a = m.alertas().find((x) => x.tipo === 'precios');
  cerca(a.monto, 10);
});

test('trends need two days and compare the halves', () => {
  const m = nuevo();
  m.estado.dias = { '2026-08-03': [venta('Latte', { total: 100 })] };
  assert.equal(m.tendencias().suficiente, false);
  m.estado.dias['2026-08-04'] = [venta('Latte', { total: 160 })];
  const t = m.tendencias();
  assert.equal(t.antes.ventaDia, 100);
  assert.equal(t.ahora.ventaDia, 160);
});

const ENCABEZADO = 'Fecha ISO,Hora,Folio,Nombre Item,Tamaño,Modificadores,Menu,Cantidad,Total';

test('the CSV import handles BOM, CRLF, quotes and several days', () => {
  const dias = nuevo().importarPolotab(`\uFEFF${ENCABEZADO}\r\n`
    + '2026-08-03T09:00:00,9:00 a.m.,1,"Bagel ""Dossis"", tostado",,,Food,1,119\r\n'
    + '2026-08-04,9:00 a.m.,2,Latte,16oz,Caliente; Leche entera,Coffee,2,168\r\n');
  assert.deepEqual(Object.keys(dias), ['2026-08-03', '2026-08-04']);
  assert.equal(dias['2026-08-03'][0][3], 'Bagel "Dossis", tostado');
  assert.deepEqual(dias['2026-08-04'][0].slice(7, 9), [2, 168]);
});

test('the CSV import rejects files that are not the sales report', () => {
  const m = nuevo();
  assert.throws(() => m.importarPolotab(''), /vacío/);
  assert.throws(() => m.importarPolotab('a,b\n1,2'), /Fecha ISO/);
  assert.throws(() => m.importarPolotab(`${ENCABEZADO}\nnope,,,,,,,1,1`), /fecha válida/);
});

test('backups are reduced to the expected types', () => {
  const m = nuevo();
  assert.deepEqual(m.limpiarAjustes({
    costosManuales: { BROWNIE: '17', X: 'abc', Y: null }, lecheTabla: { A: 'avena', B: '<b>' },
    gastosFijos: { partidas: [{ nombre: 5, monto: 'x' }, null], diasAbierto: 'x' }, otro: 1,
  }), {
    costosManuales: { BROWNIE: 17 }, lecheTabla: { A: 'avena' },
    gastosFijos: { partidas: [{ nombre: '5', monto: 0 }], diasAbierto: 25 },
  });
  assert.deepEqual(Object.keys(m.limpiarDias({ '2026-08-03': [], nope: [], '2026-08-04': 'x' })), ['2026-08-03']);
});

test('the real catalog and the demo produce consistent totals', () => {
  const m = cargar({}, ['data/catalogo.js', 'data/menu.js', 'data/demo.js', 'motor.js'],
    [...NOMBRES, 'window']);
  m.estado.dias = m.window.crearDemo(new Date(2026, 7, 31)).dias;
  m.sembrarBase();
  const suma = (xs, k) => xs.reduce((s, x) => s + x[k], 0);
  for (const iso of Object.keys(m.estado.dias)) {
    const a = m.analizar(iso);
    assert.ok(a.margen > 0 && a.margen < 1, `${iso}: margin ${a.margen}`);
    cerca(a.ventaCosteada - a.costo, a.utilidad);
    for (const grupo of [a.porProducto, a.porMenu, a.porHora]) {
      cerca(suma(grupo, 'venta'), a.venta);
      cerca(suma(grupo, 'utilidad'), a.utilidad);
    }
  }
});
