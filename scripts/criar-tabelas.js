'use strict';
/**
 * Cria (ou atualiza) as tabelas do portal num Postgres externo — o Supabase configurado no .env.
 *
 *   npm run criar-tabelas
 *
 * Roda sql/postgres.sql (idempotente: CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS; pode rodar de novo a
 * cada mudança de esquema) e liga o RLS em todas as tabelas. A conexão (direta, ou o session pooler se ela falhar)
 * está em server/conexao-pg.js. O `npm run dev` faz o mesmo na subida quando o .env tem o banco externo.
 */

const { conectarCliente, aplicarEsquema } = require('../server/conexao-pg');

async function main() {
  const cli = await conectarCliente();
  try {
    const { tabelas, novas } = await aplicarEsquema(cli);
    console.log(`Esquema aplicado: ${tabelas.length} tabelas no schema public (${novas.length} novas), RLS ligado em todas.`);
    if (novas.length) console.log(`Novas: ${novas.join(', ')}`);
  } finally {
    await cli.end();
  }
}

main().catch((e) => {
  console.error(`Erro: ${e.message}`);
  process.exit(1);
});
