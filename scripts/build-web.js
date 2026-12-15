'use strict';
/**
 * Empacota as telas para o site publicado (Vercel): public/index.html e public/app.js.
 *
 *   npm run build
 *
 * O `npm run dev` empacota na subida, em memória; este script grava os arquivos para a Vercel servir como estáticos.
 */

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const RAIZ = path.join(__dirname, '..');
const SAIDA = path.join(RAIZ, 'public');

fs.rmSync(SAIDA, { recursive: true, force: true });
fs.mkdirSync(SAIDA, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(RAIZ, 'dev', 'web', 'main.jsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  loader: { '.jsx': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: path.join(SAIDA, 'app.js'),
  logLevel: 'warning',
});

fs.writeFileSync(path.join(SAIDA, 'index.html'), `<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Portal Grupo Sete</title></head>
  <body style="margin:0;background:#f4f7f4"><div id="raiz"></div><script src="/app.js"></script></body>
</html>
`);

const kb = (f) => `${Math.round(fs.statSync(path.join(SAIDA, f)).size / 1024)} KB`;
console.log(`public/index.html, public/app.js (${kb('app.js')})`);
