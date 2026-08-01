// Precios de lista tomados del menú impreso.
// Cuando cambies la carta, actualiza este archivo y la vigencia de abajo.
window.MENU = {
  vigencia: 'marzo 2026',
  fuente: 'Menu Dossis marzo 2026.pdf',

  // Nombre del producto -> precio por tamaño. 'unico' = no se vende por tamaños.
  bebidas: {
    'ESPRESSO': { unico: 50 },
    'CORTADO': { unico: 60 },
    'FLAT WHITE': { unico: 65 },
    'ESPRESSO AMERICANO': { 12: 55, 16: 65, 20: 75 },
    'CAPPUCCINO': { 12: 74, 16: 84, 20: 95 },
    'LATTE': { 12: 74, 16: 84, 20: 95 },
    'MOCHA': { 12: 89, 16: 98, 20: 108 },
    'WHITE MOCHA': { 12: 89, 16: 98, 20: 108 },
    'CHAI LATTE': { 12: 86, 16: 95, 20: 105 },
    'CHOCOLATE': { 12: 86, 16: 95, 20: 105 },
    'TISANA FRUTAL': { 12: 69, 16: 80, 20: 92 },

    'CARAMEL LATTE': { 12: 89, 16: 99, 20: 110 },
    'SALTED CARAMEL LATTE': { 12: 89, 16: 99, 20: 110 },
    'HONEY LATTE': { 12: 89, 16: 99, 20: 110 },
    'SALTED HONEY LATTE': { 12: 89, 16: 99, 20: 110 },
    'VANILLA LATTE': { 12: 89, 16: 99, 20: 110 },
    'CINNAMON LATTE': { 12: 89, 16: 99, 20: 110 },

    'DOSSIS LATTE': { 16: 90, 20: 110 },
    'BISCOFF CLOUD LATTE': { 16: 120, 20: 140 },
    'BANANA CLOUD LATTE': { 16: 110, 20: 130 },

    'MATCHA LATTE': { 12: 92, 16: 99, 20: 108 },
    'VANILLA CLOUD MATCHA': { 16: 115, 20: 135 },
    'STRAWBERRY CLOUD MATCHA': { 16: 120, 20: 140 },
    'PISTACHIO MATCHA LATTE': { 16: 120 },

    'COLD BREW': { 12: 70, 16: 80, 20: 90 },
    'ESPRESSO TONIC': { 12: 90, 16: 98, 20: 107 },
    'COLD BREW TONIC': { 12: 90, 16: 98, 20: 107 },

    'STRAWBERRY FIZZ': { 16: 70, 20: 85 },
    'LEMONADE FIZZ': { 16: 70, 20: 85 },
    'PINK LEMONADE FIZZ': { 16: 75, 20: 90 },

    'FRAPPE SIN CAFE': { 16: 99, 20: 115 },
    'FRAPPE CON CAFE': { 16: 109, 20: 125 },

    'CACAO PROTEIN SMOOTHIE': { 16: 159 },
    'STRAWBERRY COLLAGEN SMOOTHIE': { 16: 159 },
  },

  alimentos: {
    'EGG BOAT': 159,
    'BAGEL HUEVO Y TOCINO': 149,
    'BAGEL DOSSIS': 119,
    'CLASSIC PANINI': 160,
    'PANIC PANINI': 185,
    'PANELA SANDWICH': 180,
    'CROISSANT DE JAMON Y QUESO': 89,
  },

  // Lo que cobras por cada extra. Es precio, no costo.
  extras: {
    'SHOT ESPRESSO EXTRA': 18,
    'JARABE': 15,
    'LECHE DE ALMENDRAS': 15,
    'LECHE DE AVENA': 15,
    'LECHE DE COCO': 15,
    'COLD FOAM': 15,
    'ENSALADA': 20,
    'PAPITAS': 20,
  },

  // El nombre del menú no siempre es el del POS o el de la receta.
  alias: {
    'TISANA': 'TISANA FRUTAL',
    'STRAWBERRY SODA': 'STRAWBERRY FIZZ',
    'BLUEBERRY SODA': 'BLUEBERRY FIZZ',
    'CHIPS': 'PAPITAS',
  },
};
