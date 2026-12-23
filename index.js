'use strict';
/**
 * Portal Grupo Sete, módulo SSCrop (Express): sincroniza dados da SSCrop para o banco do portal e expõe as telas
 * - Lavouras: plantio, produtividade, gestão à vista e apontamento da colheita (server/rotas/lavouras.js);
 * - Contratos: contratos de venda, entrega e recebimento (server/rotas/contratos.js);
 * - Compras: extrato por produto das notas fiscais de compra recebidas (server/rotas/compras.js).
 * Tela nova: um arquivo em server/rotas/ montado abaixo e a tela em web/<tela>/, registrada em web/telas.js.
 *
 * Uso (no servidor do portal, depois da sessão/login):
 *
 *   const criarModuloSscrop = require('./modulo-sscrop');
 *   const sscrop = criarModuloSscrop({
 *     getUsuario: (req) => req.user && { id: req.user.id, nome: req.user.nome },
 *     query: async (sql, params) => (await pool.query(sql, params)).rows,   // pg
 *     dialeto: 'postgres',                                                 // 'postgres' | 'mysql'
 *     podeSincronizar: (usuario) => usuario.admin === true,                // opcional
 *     podeFecharTalhao: (usuario) => usuario.perfil === 'colheita',        // opcional: quem aponta a área colhida
 *     podeVerContratos: (usuario) => usuario.perfil === 'comercial',       // opcional: quem vê os contratos de venda
 *     podeVerCompras: (usuario) => usuario.perfil === 'financeiro',        // opcional: quem vê as notas de compra
 *     podeVerFinanceiro: (usuario) => usuario.perfil === 'financeiro',     // opcional: quem vê o financeiro (padrão: = compras)
 *     podeVerAuditoria: (usuario) => usuario.perfil === 'financeiro',      // opcional: quem vê a auditoria (padrão: = compras)
 *     podeClassificarAuditoria: (usuario) => usuario.admin === true,      // opcional: quem marca "não é insumo" (padrão: = auditoria)
 *     podeReclassificarSafra: (usuario) => usuario.admin === true,         // opcional: quem reclassifica a safra (padrão: = financeiro)
 *     podeVerLavouras: (usuario) => true,                                  // opcional: quem vê Lavouras (padrão: todos)
 *     podeVerSuprimentos: (usuario) => true,                               // opcional: quem vê o menu Suprimentos (padrão: todos)
 *     podeAdministrar: (usuario) => true,                                  // opcional: quem vê o menu Usuários (padrão: todos)
 *     emSegundoPlano: (promessa) => waitUntil(promessa),                   // opcional: serverless (sincronização do botão)
 *     cargaCompletaNoBotao: false,                                         // opcional: botão só faz a carga do dia a dia
 *   });
 *   app.use('/api/sscrop', sscrop.router);
 *   sscrop.iniciarAgendador();   // em UMA instância só, se o portal rodar com várias
 */

const express = require('express');
const { criarClienteSscrop } = require('./server/api');
const { criarRepo } = require('./server/repo');
const { criarSincronizador } = require('./server/sync');
const { criarClassificador } = require('./server/lavouras');
const { lerConfig, lerFiltros } = require('./server/config');
const { rotasLavouras } = require('./server/rotas/lavouras');
const { rotasContratos } = require('./server/rotas/contratos');
const { rotasCompras } = require('./server/rotas/compras');
const { rotasFinanceiro } = require('./server/rotas/financeiro');
const { rotasSuprimentos } = require('./server/rotas/suprimentos');
const { rotasAuditoria } = require('./server/rotas/auditoria');
const { rotasRomaneios } = require('./server/rotas/romaneios');

function criarModuloSscrop(opcoes = {}) {
  const cfg = lerConfig(opcoes);
  const logger = opcoes.logger || console;
  if (typeof opcoes.getUsuario !== 'function') throw new Error('[sscrop] informe opcoes.getUsuario(req).');
  const podeSincronizar = typeof opcoes.podeSincronizar === 'function' ? opcoes.podeSincronizar : () => true;
  // Quem pode fechar/reabrir a colheita de um talhão (gestão à vista). Padrão: quem pode sincronizar.
  const podeFecharTalhao = typeof opcoes.podeFecharTalhao === 'function' ? opcoes.podeFecharTalhao : podeSincronizar;
  // Quem vê os contratos de venda (valores e clientes). Padrão: quem pode sincronizar.
  const podeVerContratos = typeof opcoes.podeVerContratos === 'function' ? opcoes.podeVerContratos : podeSincronizar;
  // Quem vê as notas de compra (fornecedores e valores). Padrão: quem pode sincronizar.
  const podeVerCompras = typeof opcoes.podeVerCompras === 'function' ? opcoes.podeVerCompras : podeSincronizar;
  // Quem vê o financeiro (pagamentos, recebimentos e contas bancárias). Padrão: quem vê as notas de compra.
  const podeVerFinanceiro = typeof opcoes.podeVerFinanceiro === 'function' ? opcoes.podeVerFinanceiro : podeVerCompras;
  // Quem vê a Auditoria (recebimentos de insumos × notas). Padrão: quem vê as notas de compra.
  const podeVerAuditoria = typeof opcoes.podeVerAuditoria === 'function' ? opcoes.podeVerAuditoria : podeVerCompras;
  // quem classifica notas à mão na Auditoria ("não é insumo"): padrão, quem vê a auditoria
  const podeClassificarAuditoria = typeof opcoes.podeClassificarAuditoria === 'function' ? opcoes.podeClassificarAuditoria : podeVerAuditoria;
  // quem reclassifica a safra dos lançamentos no portal (padrão: quem vê o financeiro)
  const podeReclassificarSafra = typeof opcoes.podeReclassificarSafra === 'function' ? opcoes.podeReclassificarSafra : podeVerFinanceiro;
  // Quem vê as telas Lavouras e Suprimentos (padrão: todos; o site publicado restringe pelos papéis do usuário).
  const podeVerLavouras = typeof opcoes.podeVerLavouras === 'function' ? opcoes.podeVerLavouras : () => true;
  const podeVerSuprimentos = typeof opcoes.podeVerSuprimentos === 'function' ? opcoes.podeVerSuprimentos : () => true;
  // Lavoura › Romaneios de carregamento: (usuario, acao) com acao ver | incluir | editar | excluir (padrão: todos podem)
  const podeRomaneio = typeof opcoes.podeRomaneio === 'function' ? opcoes.podeRomaneio : () => true;
  // Quem vê o menu Usuários (padrão: todos; as rotas de usuários exigem o papel de administrador do fluxo).
  const podeAdministrar = typeof opcoes.podeAdministrar === 'function' ? opcoes.podeAdministrar : () => true;
  // Mantém viva a sincronização iniciada pelo botão depois da resposta (no serverless: waitUntil da Vercel).
  const emSegundoPlano = typeof opcoes.emSegundoPlano === 'function' ? opcoes.emSegundoPlano : () => {};
  // false: o botão "Sincronizar agora" faz só a carga do dia a dia (a completa não cabe no tempo de uma função).
  const completaNoBotao = opcoes.cargaCompletaNoBotao !== false;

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
  // Suprimentos recebe arquivos (cotação, anexos) em base64: limite maior só nessas rotas
  router.use('/sup', express.json({ limit: '15mb' }));
  // romaneios: a foto da CNH ou do CRLV (a tela reduz antes de mandar; a Vercel aceita até 4,5 MB por pedido)
  router.use('/romaneios', express.json({ limit: '4mb' }));
  router.use(express.json({ limit: '10kb' }));

  const rota = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      logger.error?.(`[sscrop] ${req.method} ${req.path}: ${e.stack || e.message}`);
      res.status(500).json({ error: 'Erro interno no módulo SSCrop.' });
    }
  };

  // --- telas
  rotasLavouras(router, { repo, cfg, classificar, rota, podeFecharTalhao, podeVerLavouras, podeAdministrar });
  rotasContratos(router, { repo, cfg, classificar, rota, podeVerContratos });
  rotasCompras(router, { repo, cfg, rota, podeVerCompras, xmlEmAndamento: sync.xmlEmAndamento });
  rotasFinanceiro(router, { repo, rota, podeVerFinanceiro, podeReclassificarSafra });
  rotasAuditoria(router, { repo, api, rota, podeVerAuditoria, podeClassificarAuditoria });
  rotasRomaneios(router, { query: opcoes.query, dialeto: opcoes.dialeto || 'postgres', rota, cfg, podeRomaneio });
  rotasSuprimentos(router, { query: opcoes.query, dialeto: opcoes.dialeto || 'postgres', rota, logger, atualizarNotas: () => sync.notasRecentes(), atualizarProdutos: () => sync.atualizarProdutos() });

  router.get('/status', rota(async (req, res) => {
    res.json({
      em_andamento: sync.emAndamento(),
      usuario: { nome: req.sscropUsuario.nome || null },
      pode_sincronizar: Boolean(await podeSincronizar(req.sscropUsuario)),
      pode_ver_lavouras: Boolean(await podeVerLavouras(req.sscropUsuario)),
      pode_ver_romaneios: Boolean(await podeRomaneio(req.sscropUsuario, 'ver')),
      // a tela Lavouras abre para quem vê as lavouras ou só os romaneios (aí só com a aba Romaneios)
      pode_ver_tela_lavouras: Boolean((await podeVerLavouras(req.sscropUsuario)) || (await podeRomaneio(req.sscropUsuario, 'ver'))),
      pode_ver_suprimentos: Boolean(await podeVerSuprimentos(req.sscropUsuario)),
      pode_administrar: Boolean(await podeAdministrar(req.sscropUsuario)),
      pode_apontar_colheita: Boolean(await podeFecharTalhao(req.sscropUsuario)),
      pode_ver_contratos: Boolean(await podeVerContratos(req.sscropUsuario)),
      pode_ver_compras: Boolean(await podeVerCompras(req.sscropUsuario)),
      pode_reclassificar_safra: Boolean(await podeReclassificarSafra(req.sscropUsuario)),
      pode_ver_financeiro: Boolean(await podeVerFinanceiro(req.sscropUsuario)),
      pode_ver_auditoria: Boolean(await podeVerAuditoria(req.sscropUsuario)),
      execucoes: await repo.ultimasExecucoes(),
    });
  }));

  router.post('/sincronizar', rota(async (req, res) => {
    if (!(await podeSincronizar(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para sincronizar.' });
    if (sync.emAndamento()) return res.status(409).json({ error: 'Já existe uma sincronização em andamento.' });
    emSegundoPlano(sync.sincronizar(completaNoBotao ? undefined : { completa: false })
      .catch((e) => logger.error?.(`[sscrop] sincronização: ${e.message}`)));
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

  return { router, iniciarAgendador, pararAgendador, sincronizar: (o) => sync.sincronizar(o) };
}

module.exports = criarModuloSscrop;
module.exports.criarModuloSscrop = criarModuloSscrop;
module.exports.lerConfig = lerConfig;
module.exports.lerFiltros = lerFiltros;
