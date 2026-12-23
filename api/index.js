'use strict';
/**
 * Site publicado na Vercel (gruposete.vercel.app): as rotas /api/* do portal numa função.
 * As telas são estáticas (npm run build → public/); vercel.json manda /api/* para cá.
 *
 * - Banco: o Postgres do Supabase (server/conexao-pg.js), com as variáveis DB_* configuradas na Vercel.
 * - Login obrigatório: os usuários do fluxo de compras (tela Suprimentos › Usuários), pelo cookie de sessão dele.
 *   Sem sessão, só as rotas de login de Suprimentos (/sup/sessao, /sup/entrar...) respondem; o resto devolve 401.
 * - Papéis por tela: lavouras (Lavouras e apontar a colheita), comercial (Contratos), financeiro (Compras e Financeiro,
 *   e reclassificar a safra); algum papel do fluxo de compras para ver Suprimentos. O administrador vê tudo; o botão
 *   Sincronizar aparece para quem tem "Sincronizar com a SSCrop" no perfil (e para o administrador).
 * - Sincronização: só a carga do dia a dia (cerca de 2 min; a função tem até 300 s). A carga completa leva de 7 a
 *   30 min e roda pelo `npm run dev`. O cron da Vercel (vercel.json) chama /api/cron/sincronizar uma vez por dia.
 */

const express = require('express');
const { waitUntil } = require('@vercel/functions');
const criarModuloSscrop = require('..');
const { criarPool } = require('../server/conexao-pg');
const { criarLeitorSessao } = require('../server/rotas/suprimentos');
const F = require('../server/suprimentos/fluxo');

let pronto = null;

async function montar() {
  const { pool } = await criarPool(console, { max: 3, idleMs: 10000 });
  const query = async (sql, params) => (await pool.query(sql, params)).rows;
  const usuarioDaSessao = criarLeitorSessao({ query, dialeto: 'postgres' });

  const tem = (papel) => (u) => Boolean(u && u.id !== 'anonimo' && F.tem(u, papel));
  // telas do portal: pelo perfil de acesso (tela × ação; administrador vê tudo)
  const pode = (recurso, acao) => (u) => Boolean(u && u.id !== 'anonimo' && F.pode(u, recurso, acao));
  const sscrop = criarModuloSscrop({
    query,
    dialeto: 'postgres',
    config: { baixarXml: false }, // o XML das notas baixa em segundo plano por muito tempo: fica com o `npm run dev`
    getUsuario: async (req) => {
      const u = await usuarioDaSessao(req);
      if (u) return u;
      // Sem sessão: Suprimentos tem o próprio login (e exige a sessão nas outras rotas dele)
      return req.path.startsWith('/sup/') ? { id: 'anonimo', nome: null, papeis: '' } : null;
    },
    podeSincronizar: pode('sincronizacao', 'editar'), // perfil de acesso (o administrador sempre pode)
    podeVerLavouras: pode('lavouras', 'ver'),
    podeFecharTalhao: pode('lavouras', 'editar'),
    podeVerContratos: pode('contratos', 'ver'),
    podeVerCompras: pode('compras', 'ver'),
    podeVerFinanceiro: pode('financeiro', 'ver'),
    podeVerAuditoria: pode('auditoria', 'ver'),
    podeClassificarAuditoria: pode('auditoria', 'editar'),
    podeReclassificarSafra: pode('financeiro', 'editar'),
    podeAdministrar: tem('admin'),
    podeVerSuprimentos: (u) => Boolean(u && F.veSuprimentos(u)),
    podeRomaneio: (u, acao) => pode('romaneios', acao)(u),
    emSegundoPlano: (promessa) => waitUntil(promessa),
    cargaCompletaNoBotao: false,
  });

  const app = express();
  app.set('trust proxy', 1); // cookie Secure atrás do proxy da Vercel
  app.disable('x-powered-by');

  // Cron da Vercel (Authorization: Bearer CRON_SECRET): carga do dia a dia
  app.get('/api/cron/sincronizar', async (req, res) => {
    const segredo = process.env.CRON_SECRET;
    if (!segredo || req.get('authorization') !== `Bearer ${segredo}`) return res.status(401).json({ error: 'Não autorizado.' });
    try {
      const resultados = await sscrop.sincronizar({ completa: false });
      return res.json({ ok: resultados.every((r) => r.status === 'ok'), resultados });
    } catch (e) {
      console.error(`[cron] ${e.message}`);
      return res.status(500).json({ error: e.message });
    }
  });

  app.use('/api/sscrop', sscrop.router);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));
  return app;
}

module.exports = async (req, res) => {
  if (!pronto) pronto = montar().catch((e) => { pronto = null; throw e; });
  let app;
  try {
    app = await pronto;
  } catch (e) {
    console.error(`[portal] não iniciou: ${e.stack || e.message}`);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ error: `O portal não iniciou: ${e.message} Confira as variáveis de ambiente na Vercel.` }));
  }
  return app(req, res);
};
