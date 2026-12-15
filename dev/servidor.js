'use strict';
/**
 * Servidor local para ver o módulo funcionando, sem o portal:
 * - banco: o Postgres externo (Supabase) do .env, se DB_HOST e DB_PASSWORD estiverem preenchidos; senão o Postgres
 *   embutido (PGlite), gravado em dev/.dados. BANCO=local força o embutido mesmo com o .env preenchido;
 * - Express com o módulo em /api/sscrop e um usuário fixo "local";
 * - a tela web/Lavouras.jsx empacotada pelo esbuild.
 *
 *   npm run dev            →  http://localhost:3333
 *
 * Na subida ele sincroniza com a SSCrop (cerca de 1 minuto). Credenciais vêm do .env.
 */

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const esbuild = require('esbuild');
const criarModuloSscrop = require('..');
const { temBancoExterno, criarPool, aplicarEsquema } = require('../scripts/conexao-pg');

const RAIZ = path.join(__dirname, '..');
const PORTA = Number(process.env.PORTA) || 3333;

async function main() {
  // --- banco
  let query;
  let banco;
  if (process.env.BANCO !== 'local' && temBancoExterno()) {
    const { pool, descricao } = await criarPool();
    const cli = await pool.connect();
    try {
      const { tabelas, novas } = await aplicarEsquema(cli);
      if (novas.length) console.log(`Tabelas novas no banco externo: ${novas.join(', ')} (${tabelas.length} no total).`);
    } finally {
      cli.release();
    }
    query = async (sql, params) => (await pool.query(sql, params)).rows;
    banco = `Supabase ${descricao}`;
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const pastaDados = path.join(__dirname, '.dados');
    const db = new PGlite(pastaDados);
    await db.exec(fs.readFileSync(path.join(RAIZ, 'sql', 'postgres.sql'), 'utf8'));
    query = async (sql, params) => (await db.query(sql, params)).rows;
    banco = `local ${pastaDados}`;
  }

  // --- front
  const build = await esbuild.build({
    entryPoints: [path.join(__dirname, 'web', 'main.jsx')],
    bundle: true,
    write: false,
    format: 'iife',
    loader: { '.jsx': 'jsx' },
    define: { 'process.env.NODE_ENV': '"development"' },
    logLevel: 'warning',
  });
  const appJs = build.outputFiles[0].text;

  // --- módulo
  const sscrop = criarModuloSscrop({
    getUsuario: () => ({ id: 'local', nome: 'Local' }),
    query,
    dialeto: 'postgres',
  });

  const app = express();
  app.use('/api/sscrop', sscrop.router);
  app.get('/app.js', (req, res) => res.type('application/javascript').send(appJs));
  app.get('/', (req, res) => res.type('html').send(`<!doctype html>
<html lang="pt-BR">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Portal Grupo Sete</title></head>
  <body style="margin:0;background:#f4f7f4"><div id="raiz"></div><script src="/app.js"></script></body>
</html>`));

  app.listen(PORTA, '127.0.0.1', () => {
    console.log(`Portal Grupo Sete: http://localhost:${PORTA}`);
    console.log(`Banco: ${banco}`);
  });

  // Sincroniza na subida, se a última sincronização tiver mais de 1 hora (reiniciar não espera de novo).
  const [ultima] = await query("SELECT MAX(finalizado_em) AS fim FROM sscrop_execucoes WHERE status = 'ok'");
  const idadeMin = ultima && ultima.fim ? (Date.now() - new Date(ultima.fim).getTime()) / 60000 : Infinity;
  if (idadeMin < 60) {
    console.log(`Última sincronização há ${Math.round(idadeMin)} min: não sincroniza agora (use o botão "Sincronizar agora").`);
    return;
  }
  console.log('Sincronizando com a SSCrop...');
  const inicio = Date.now();
  const resultados = await sscrop.sincronizar();
  for (const r of resultados) console.log(`  ${r.recurso}: ${r.status}${r.erro ? ` (${r.erro})` : ` (${r.registros})`}`);
  console.log(`Sincronização concluída em ${Math.round((Date.now() - inicio) / 1000)} s.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
