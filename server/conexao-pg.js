'use strict';
/**
 * Conexão com o Postgres externo (Supabase) do .env, usada por `npm run criar-tabelas`, pelo `npm run dev` e pelo
 * site publicado (api/index.js).
 *
 * Lê DB_HOST, DB_PORT, DB_NAME, DB_USER e DB_PASSWORD. Se a conexão direta falhar (no Supabase ela é IPv6), usa o
 * pooler de DATABASE_URL_POOLER (IPv4), com a mesma senha:
 * - os servidores (criarPool: `npm run dev` e a Vercel) usam o modo transação (porta 6543, ou DB_POOLER_PORTA_TRANSACAO):
 *   as conexões são compartilhadas entre os clientes. No modo sessão (porta 5432) cada conexão do pool fica presa a um
 *   cliente, e o Supabase aceita só 15: com várias instâncias da Vercel o limite estoura ("max clients reached").
 *   O portal não usa transações (BEGIN/COMMIT) nem prepared statements com nome, então o modo transação serve.
 * - o `npm run criar-tabelas` (conectarCliente) usa o modo sessão da URL.
 */

const fs = require('node:fs');
const path = require('node:path');
const { Client, Pool } = require('pg');

const SQL = path.join(__dirname, '..', 'sql', 'postgres.sql');

/** true se o .env tem um banco externo configurado (DB_HOST e uma senha que não seja o texto de exemplo). */
function temBancoExterno(e = process.env) {
  return Boolean(e.DB_HOST && e.DB_PASSWORD && !/SUA_SENHA|SUA-SENHA|<|COLE_AQUI/i.test(e.DB_PASSWORD));
}

function configPg(e = process.env) {
  const senha = e.DB_PASSWORD || '';
  if (!temBancoExterno(e)) {
    throw new Error('DB_HOST/DB_PASSWORD do .env não configurados (ou ainda com o texto de exemplo). Redefina a senha no Supabase (Project Settings › Database › Reset database password) e coloque em DB_PASSWORD.');
  }
  const base = { ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 };
  const direta = { ...base, host: e.DB_HOST, port: Number(e.DB_PORT) || 5432, database: e.DB_NAME || 'postgres', user: e.DB_USER || 'postgres', password: senha };
  let pooler = null;
  if (e.DATABASE_URL_POOLER) {
    const u = new URL(e.DATABASE_URL_POOLER);
    pooler = { ...base, host: u.hostname, port: Number(u.port) || 5432, database: u.pathname.slice(1) || 'postgres', user: decodeURIComponent(u.username), password: senha };
  }
  return { direta, pooler };
}

/**
 * Testa a direta e, se falhar, o pooler; devolve a configuração que conectou e o nome dela.
 * transacao: o pooler no modo transação (servidores).
 */
async function escolherConexao(logger = console, { transacao = false } = {}) {
  const { direta, pooler: sessao } = configPg();
  const pooler = sessao && transacao ? { ...sessao, port: Number(process.env.DB_POOLER_PORTA_TRANSACAO) || 6543 } : sessao;
  try {
    const cli = new Client(direta);
    await cli.connect();
    await cli.end();
    return { c: direta, nome: 'direta' };
  } catch (erro) {
    if (!pooler) throw erro;
    logger.log(`Conexão direta falhou (${erro.code || erro.message}); usando o pooler (modo ${transacao ? 'transação' : 'sessão'})…`);
    const cli = new Client(pooler);
    await cli.connect();
    await cli.end();
    return { c: pooler, nome: transacao ? 'pooler, modo transação' : 'pooler, modo sessão' };
  }
}

async function conectarCliente(logger = console) {
  const { c, nome } = await escolherConexao(logger);
  const cli = new Client(c);
  await cli.connect();
  logger.log(`Conectado (${nome}): ${c.host}:${c.port}/${c.database} como ${c.user}`);
  return cli;
}

/** Pool para o servidor, pelo pooler no modo transação (ver o topo). idleMs: fecha as conexões ociosas. */
async function criarPool(logger = console, { max = 5, idleMs = 30000 } = {}) {
  const { c, nome } = await escolherConexao(logger, { transacao: true });
  const pool = new Pool({ ...c, max, idleTimeoutMillis: idleMs });
  pool.on('error', (e) => logger.error(`[pg] ${e.message}`));
  return { pool, descricao: `${c.host}:${c.port}/${c.database} (${nome})` };
}

/**
 * Roda sql/postgres.sql (idempotente) e liga o RLS em todas as tabelas do schema public: no Supabase elas ficam
 * expostas pela API REST para quem tem a chave pública; com RLS e sem políticas, a API pública não lê nem grava
 * nada, e o portal, que conecta como dono das tabelas, continua com acesso total.
 */
async function aplicarEsquema(cli) {
  const listar = async (extra = '') => (await cli.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'${extra} ORDER BY 1`)).rows.map((r) => r.table_name);
  const antes = new Set(await listar());
  await cli.query(fs.readFileSync(SQL, 'utf8'));
  const depois = await listar(" AND table_type = 'BASE TABLE'");
  for (const t of depois) {
    // eslint-disable-next-line no-await-in-loop
    await cli.query(`ALTER TABLE public."${t.replace(/"/g, '""')}" ENABLE ROW LEVEL SECURITY`);
  }
  return { tabelas: depois, novas: depois.filter((t) => !antes.has(t)) };
}

module.exports = { temBancoExterno, configPg, conectarCliente, criarPool, aplicarEsquema };
