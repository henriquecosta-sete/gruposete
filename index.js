'use strict';
/**
 * Módulo SSCrop para o portal Gran7 (Express): sincroniza dados da SSCrop para o banco do portal e
 * expõe a visão de lavouras (safra, fazenda, cultura, talhão, área plantada e variedade).
 *
 * Uso (no servidor do portal, depois da sessão/login):
 *
 *   const criarModuloSscrop = require('./modulo-sscrop');
 *   const sscrop = criarModuloSscrop({
 *     getUsuario: (req) => req.user && { id: req.user.id, nome: req.user.nome },
 *     query: async (sql, params) => (await pool.query(sql, params)).rows,   // pg
 *     dialeto: 'postgres',                                                 // 'postgres' | 'mysql'
 *     podeSincronizar: (usuario) => usuario.admin === true,                // opcional
 *   });
 *   app.use('/api/sscrop', sscrop.router);
 *   sscrop.iniciarAgendador();   // em UMA instância só, se o portal rodar com várias
 */

const express = require('express');
const { criarClienteSscrop } = require('./server/api');
const { criarRepo } = require('./server/repo');
const { criarSincronizador } = require('./server/sync');
const { montarLavouras, criarClassificador } = require('./server/lavouras');
const { lerConfig, lerFiltros } = require('./server/config');
const { montarProdutividade } = require('./server/produtividade');

function criarModuloSscrop(opcoes = {}) {
  const cfg = lerConfig(opcoes);
  const logger = opcoes.logger || console;
  if (typeof opcoes.getUsuario !== 'function') throw new Error('[sscrop] informe opcoes.getUsuario(req).');
  const podeSincronizar = typeof opcoes.podeSincronizar === 'function' ? opcoes.podeSincronizar : () => true;

  const repo = criarRepo({ query: opcoes.query, dialeto: opcoes.dialeto || 'postgres' });
  const api = opcoes.api || criarClienteSscrop({ url: cfg.url, email: cfg.email, senha: cfg.senha, logger });
  const sync = criarSincronizador({ api, repo, cfg, logger });
  const classificar = criarClassificador(cfg);

  const router = express.Router();

  // --- login do portal
  router.use(async (req, res, next) => {
    try {
      const usuario = await opcoes.getUsuario(req);
      if (!usuario) return res.status(401).json({ error: 'Faça login no portal.' });
      req.sscropUsuario = usuario;
      return next();
    } catch (e) {
      return next(e);
    }
  });

  // --- proteção CSRF: alterações só por fetch JSON da mesma origem
  router.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!req.is('application/json')) return res.status(415).json({ error: 'Envie JSON (Content-Type: application/json).' });
    const origem = req.get('origin');
    if (origem) {
      let host = '';
      try { host = new URL(origem).host; } catch { /* origem inválida */ }
      if (host !== req.get('host')) return res.status(403).json({ error: 'Origem não permitida.' });
    }
    return next();
  });

  const rota = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      logger.error?.(`[sscrop] ${req.method} ${req.path}: ${e.stack || e.message}`);
      res.status(500).json({ error: 'Erro interno no módulo SSCrop.' });
    }
  };

  router.get('/filtros', rota(async (req, res) => {
    res.json(await repo.filtros({ culturasIgnorar: cfg.culturasIgnorar }));
  }));

  router.get('/lavouras', rota(async (req, res) => {
    const { safra_id: safraId, fazenda_id: fazendaId, cultura_id: culturaId, inativos } = req.query;
    const dados = await repo.dadosLavouras({
      safraId, fazendaId, culturaId, incluirInativos: inativos === '1', culturasIgnorar: cfg.culturasIgnorar,
    });
    res.json(montarLavouras(dados.talhoes, dados.plantios, { classificar }));
  }));

  router.get('/produtividade', rota(async (req, res) => {
    const { safra_id: safraId, fazenda_id: fazendaId, cultura_id: culturaId, inativos } = req.query;
    const dados = await repo.dadosLavouras({
      safraId, fazendaId, culturaId, incluirInativos: inativos === '1', culturasIgnorar: cfg.culturasIgnorar, incluirColheitas: true,
    });
    const { lavouras } = montarLavouras(dados.talhoes, dados.plantios, { classificar });
    res.json(montarProdutividade(lavouras, dados.colheitas, { pesoSaca: cfg.pesoSaca, pesoArroba: cfg.pesoArroba }));
  }));

  router.get('/status', rota(async (req, res) => {
    res.json({
      em_andamento: sync.emAndamento(),
      pode_sincronizar: Boolean(await podeSincronizar(req.sscropUsuario)),
      execucoes: await repo.ultimasExecucoes(),
    });
  }));

  router.post('/sincronizar', rota(async (req, res) => {
    if (!(await podeSincronizar(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para sincronizar.' });
    if (sync.emAndamento()) return res.status(409).json({ error: 'Já existe uma sincronização em andamento.' });
    sync.sincronizar().catch((e) => logger.error?.(`[sscrop] sincronização: ${e.message}`));
    return res.status(202).json({ ok: true });
  }));

  // --- agendador
  let intervalo = null;
  let primeira = null;
  const ciclo = () => sync.sincronizar().catch((e) => logger.error?.(`[sscrop] sincronização agendada: ${e.message}`));
  function iniciarAgendador() {
    if (intervalo) return;
    primeira = setTimeout(ciclo, 60 * 1000);
    intervalo = setInterval(ciclo, cfg.intervaloHoras * 3600 * 1000);
    primeira.unref?.();
    intervalo.unref?.();
  }
  function pararAgendador() {
    clearTimeout(primeira);
    clearInterval(intervalo);
    primeira = null;
    intervalo = null;
  }

  return { router, iniciarAgendador, pararAgendador, sincronizar: () => sync.sincronizar() };
}

module.exports = criarModuloSscrop;
module.exports.criarModuloSscrop = criarModuloSscrop;
module.exports.lerConfig = lerConfig;
module.exports.lerFiltros = lerFiltros;
