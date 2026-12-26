// Loads the browser scripts in Node. They share globals instead of using
// modules, so they are joined and run as one function. Every call starts clean.
const fs = require('node:fs');
const path = require('node:path');

const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

module.exports = function cargar(window, archivos, nombres, globales = {}) {
  const codigo = archivos.map(leer).join('\n');
  return new Function('window', ...Object.keys(globales),
    `${codigo}\nreturn { ${nombres.join(', ')} };`)(window, ...Object.values(globales));
};
