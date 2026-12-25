// Ventas FICTICIAS para el modo demo (?demo en la URL).
//
// Nada de esto salió del punto de venta: los tickets se inventan aquí con una
// semilla fija, así que la demo siempre muestra lo mismo. Las fechas se
// calculan hacia atrás desde hoy para que no envejezca.
window.crearDemo = function crearDemo(hoy = new Date()) {
  let semilla = 20260801;
  const azar = () => {            // mulberry32
    semilla = (semilla + 0x6D2B79F5) | 0;
    let t = Math.imul(semilla ^ (semilla >>> 15), 1 | semilla);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const elegir = (pares) => {     // [[valor, peso], ...]
    let r = azar() * pares.reduce((s, [, p]) => s + p, 0);
    for (const [v, p] of pares) { r -= p; if (r < 0) return v; }
    return pares[pares.length - 1][0];
  };

  const { bebidas, alimentos } = window.MENU;
  // nombre, categoría, temperatura (null = no se elige), lleva leche, peso
  const carta = [
    ['Latte', 'The Classics', 'ambas', true, 16],
    ['Cappuccino', 'The Classics', 'Caliente', true, 11],
    ['Espresso Americano', 'The Classics', 'ambas', false, 12],
    ['Flat White', 'The Classics', 'Caliente', true, 5],
    ['Mocha', 'The Classics', 'ambas', true, 5],
    ['Chai Latte', 'The Classics', 'ambas', true, 6],
    ['Vanilla Latte', 'Lattes', 'ambas', true, 9],
    ['Caramel Latte', 'Lattes', 'ambas', true, 7],
    ['Dossis Latte', 'Lattes', 'Frio', true, 8],
    ['Biscoff Cloud Latte', 'Lattes', 'Frio', true, 6],
    ['Matcha Latte', 'Matcha', 'ambas', true, 8],
    ['Strawberry Cloud Matcha', 'Matcha', 'Frio', true, 6],
    ['Cold Brew', 'Cold Brew', null, false, 6],
    ['Lemonade Fizz', 'Fizzy', null, false, 4],
    ['Concha de vainilla', 'Pan dulce', null, false, 8],
    ['Rol de canela', 'Pan dulce', null, false, 6],
    ['Galleta chocochip', 'Pan dulce', null, false, 6],
    ['Bagel Dossis', 'Alimentos', null, false, 4],
  ];
  const LECHES_DEMO = [['Leche entera', 50], ['Leche deslactosada', 22],
    ['Leche de avena', 16], ['Leche de almendra', 12]];
  const HORAS = [[8, 12], [9, 15], [10, 13], [11, 9], [12, 7], [13, 6],
    [14, 6], [15, 8], [16, 11], [17, 10], [18, 7], [19, 4]];
  // De domingo a sábado. El domingo está cerrado.
  const TICKETS = [0, 38, 42, 45, 47, 58, 64];

  const dias = {};
  let folio = 1000;
  for (let atras = 21; atras >= 1; atras--) {
    const f = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - atras);
    const tickets = TICKETS[f.getDay()];
    if (!tickets) continue;
    const iso = [f.getFullYear(), String(f.getMonth() + 1).padStart(2, '0'),
      String(f.getDate()).padStart(2, '0')].join('-');
    const filas = [];

    for (let i = Math.round(tickets * (0.85 + azar() * 0.3)); i > 0; i--) {
      folio += 1;
      const h = elegir(HORAS);
      const hora = `${h % 12 || 12}:${String(Math.floor(azar() * 60)).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}`;

      for (let n = elegir([[1, 60], [2, 32], [3, 8]]); n > 0; n--) {
        const [nombre, menu, temp, leche] = elegir(carta.map((c) => [c, c[4]]));
        const clave = nombre.toUpperCase();
        const precios = bebidas[clave];
        const tams = precios && precios.unico == null ? Object.keys(precios) : [];
        const oz = tams.length ? elegir(tams.map((t) => [t, t === '16' ? 5 : 3])) : '';
        const pan = Object.entries(window.CATALOGO.pan).find(([k]) => k.toUpperCase() === clave);
        let precio = precios ? (precios.unico ?? precios[oz]) : (alimentos[clave] ?? pan[1].precio);

        const mods = [];
        if (temp) mods.push(temp === 'ambas' ? elegir([['Frio', 6], ['Caliente', 4]]) : temp);
        if (leche) {
          const l = elegir(LECHES_DEMO);
          mods.push(l);
          if (/avena|almendra/.test(l)) precio += 15;
        }
        if (leche && azar() < 0.07) { mods.push('Shot extra'); precio += 18; }
        filas.push([iso, hora, String(folio), nombre, oz ? `${oz}oz` : '',
          mods.join('; '), menu, 1, precio]);
      }
    }
    dias[iso] = filas;
  }

  return {
    dias,
    ajustes: {
      gastosFijos: {
        partidas: [
          { nombre: 'Renta', monto: 18000 },
          { nombre: 'Nómina', monto: 32000 },
          { nombre: 'Luz', monto: 4500 },
          { nombre: 'Agua', monto: 900 },
          { nombre: 'Internet y teléfono', monto: 800 },
          { nombre: 'Contador', monto: 2500 },
        ],
        diasAbierto: 26,
      },
    },
  };
};
