'use strict';
/** Rotas da tela Compras: extrato por produto das notas fiscais de compra (NF-e e NFS-e recebidas na SSCrop). */

const { montarExtrato, montarAnalitico, filtrarLinhas, resumoNaturezas } = require('../notas');
const cfop = require('../cfop');
const catalogo = require('../catalogo');
const receituario = require('../receituario');
const { listarExcecoes, excecoesCsv } = require('../excecoes');
const { agruparFornecedores } = require('../fornecedores');
const { classificarLinhas, arvoreCompleta } = require('../classificacao');

const CACHE_MS = 60 * 1000;

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const TIPOS = ['', 'nfe', 'nfse'];

/** Padrão do período: os últimos 3 meses (do dia 1º de dois meses atrás até hoje), não antes de SSCROP_NOTAS_DESDE. */
function periodoPadrao(desde, hoje = new Date()) {
  const ate = hoje.toLocaleDateString('sv-SE');
  const inicio = new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1).toLocaleDateString('sv-SE');
  return { de: inicio < desde ? desde : inicio, ate };
}

function rotasCompras(router, { repo, cfg, rota, podeVerCompras, xmlEmAndamento }) {
  const desde = cfg.notasDesde || '2025-07-01';
  setImmediate(() => { try { catalogo.carregar(); receituario.carregar(); } catch (e) { console.error('[sscrop] catálogo de materiais:', e.message); } });

  /** Itens das notas do período, cada um com a classificação (grupo e tipo, por NCM e pela descrição). */
  // Todas as notas desde SSCROP_NOTAS_DESDE classificadas (o histórico de agrupamentos usa todas), em cache por 1 minuto;
  // gravar um de/para limpa o cache.
  let cache = null;
  const todas = async () => {
    if (cache && Date.now() - cache.em < CACHE_MS) return cache.promessa;
    const promessa = Promise.all([repo.itensNotasCompra({ de: desde }), repo.despesasDasNotas(), repo.tiposDespesa(), repo.deParaCompras(),
      repo.fornecedoresNotasCompra(desde)])
      .then(([linhas, despesas, tipos, dePara, forn]) => {
        const fornecedores = agruparFornecedores(forn);
        return {
          linhas: classificarLinhas(linhas, { despesas, tipos, dePara }).map((l) => ({ ...l, natureza: cfop.natureza(l.cfop, l.tipo),
            fornecedor_grupo: fornecedores.deNome.get(String(l.fornecedor || '').trim()) || null })),
          tipos, fornecedores: fornecedores.grupos,
        };
      });
    cache = { em: Date.now(), promessa };
    promessa.catch(() => { cache = null; });
    return promessa;
  };
  /** Itens das notas do período, cada um com a classificação (SSCrop, histórico, NCM, planilha). */
  const linhasDe = async (f) => (await todas()).linhas.filter((l) => (!f.de || String(l.emissao) >= f.de) && (!f.ate || String(l.emissao) <= f.ate));
  // Fornecedores, valores e produtos comprados: só para quem tem permissão.
  const exigir = (fn) => rota(async (req, res) => {
    if (!(await podeVerCompras(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para ver as notas de compra.' });
    return fn(req, res);
  });

  const filtrosDe = (req) => {
    const q = req.query;
    const p = periodoPadrao(desde);
    const de = DATA.test(String(q.de || '')) ? String(q.de) : p.de;
    const ate = DATA.test(String(q.ate || '')) ? String(q.ate) : p.ate;
    return {
      de: de < desde ? desde : de,
      ate,
      tipo: TIPOS.includes(q.tipo) ? q.tipo : '',
      destinatario: String(q.destinatario || '').trim().slice(0, 255),
      fornecedor: String(q.fornecedor || '').trim().slice(0, 255),
      // fornecedores agrupados (server/fornecedores.js): ids separados por vírgula
      fornecedores: String(q.fornecedores || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100),
      produto: String(q.produto || '').trim().slice(0, 255),
      busca: String(q.busca || '').slice(0, 100),
      numero: String(q.numero || '').replace(/\D/g, '').slice(0, 20),
      categoria: String(q.categoria || '').trim().slice(0, 100),
      grupo: String(q.grupo || '').trim().slice(0, 100),
      arquivadas: q.arquivadas === '1' || q.arquivadas === 'true',
      // padrão: só o que movimenta o financeiro (compras, devoluções, serviços...); &operacoes=todas traz remessas e retornos
      operacoes: q.operacoes === 'todas' ? 'todas' : 'financeiro',
    };
  };

  router.get('/compras/filtros', exigir(async (req, res) => {
    const cat = catalogo.carregar();
    const tipos = await repo.tiposDespesa();
    res.json({
      desde, padrao: periodoPadrao(desde), ...(await repo.filtrosNotasCompra(desde)), fornecedores: (await todas()).fornecedores,
      classificacao: arvoreCompleta(tipos, cat),
      catalogo: { itens: cat.itens.length, grupos: cat.grupos.length, gerado_em: cat.gerado_em },
      receituario: (() => { const r = receituario.carregar(); return r ? { produtos: r.produtos, gerado_em: r.gerado_em, fonte: r.fonte } : null; })(),
    });
  }));

  // ?de=AAAA-MM-DD&ate=&tipo=nfe|nfse&destinatario=&fornecedores=<id>,<id>&busca=&arquivadas=1&categoria=<tipo da classificação>&grupo=
  // &operacoes=todas (padrão: só o que movimenta o financeiro, pela natureza da operação — CFOP)
  // Extrato por produto (sem a lista de compras de cada um: ver /compras/produto) e as notas do período.
  router.get('/compras', exigir(async (req, res) => {
    const f = filtrosDe(req);
    const todasDoPeriodo = filtrarLinhas(await linhasDe(f), { ...f, produto: '', operacoes: 'todas' });
    const linhas = f.operacoes === 'todas' ? todasDoPeriodo : todasDoPeriodo.filter((l) => !l.natureza || l.natureza.financeiro);
    const extrato = montarExtrato(linhas);
    // o resumo por tipo > grupo mostra sempre todos os tipos (sem o filtro de tipo/grupo), com o escolhido destacado na tela
    const resumo = f.categoria || f.grupo
      ? montarExtrato(filtrarLinhas(await linhasDe(f), { ...f, produto: '', categoria: '', grupo: '' })).classificacao
      : extrato.classificacao;
    res.json({
      filtros: f,
      totais: extrato.totais,
      produtos: extrato.produtos.map(({ compras, ...p }) => p),
      notas: extrato.notas,
      classificacao: resumo,
      naturezas: resumoNaturezas(todasDoPeriodo),
      xml: { ...(await repo.andamentoXml(desde)), baixando: Boolean(xmlEmAndamento()), desde },
    });
  }));

  // Exceções da classificação para validação posterior (server/excecoes.js), com os mesmos filtros;
  // &excecao=<tipo> filtra; &formato=csv baixa a planilha. Lista de 300 em 300 (&inicio=).
  router.get('/compras/excecoes', exigir(async (req, res) => {
    const f = filtrosDe(req);
    const { resumo, lista } = listarExcecoes(filtrarLinhas(await linhasDe(f), { ...f, produto: '' }));
    const tipo = String(req.query.excecao || '');
    const filtrada = tipo ? lista.filter((x) => x.tipo === tipo) : lista;
    if (req.query.formato === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="excecoes-compras-${f.de}-a-${f.ate}.csv"`);
      return res.send(excecoesCsv(filtrada));
    }
    const inicio = Math.max(0, Number.parseInt(req.query.inicio, 10) || 0);
    return res.json({ resumo, total: filtrada.length, inicio, lista: filtrada.slice(inicio, inicio + 300) });
  }));

  // Mesmos filtros + &produto=<descrição>: cada compra do produto (nota, fornecedor, quantidade, unitário, total).
  router.get('/compras/produto', exigir(async (req, res) => {
    const f = filtrosDe(req);
    if (!f.produto) return res.status(400).json({ error: 'Informe o produto.' });
    const unidade = String(req.query.unidade || '').trim();
    const linhas = filtrarLinhas(await linhasDe(f), f)
      .filter((l) => !unidade || String(l.unidade || '').trim() === unidade);
    const p = montarExtrato(linhas).produtos[0];
    return res.json({ compras: p ? p.compras : [] });
  }));

  // De/para de um item (vale para todos os itens com a mesma descrição e passa na frente das outras fontes).
  // Body: { "descricao": "PARAFUSO SEXT 1/2", "categoria": "Oficina geral", "grupo": "Peças e acessórios" }
  // (tipo > grupo da planilha, na escrita da tela, como em /compras/filtros); grupo null ou "" apaga o de/para.
  router.post('/compras/classificacao', exigir(async (req, res) => {
    const { descricao, categoria, grupo } = req.body || {};
    const chave = catalogo.chaveDescricao(descricao);
    if (!chave) return res.status(400).json({ error: 'Informe a descrição do item.' });
    if (grupo) {
      const arvore = arvoreCompleta(await repo.tiposDespesa());
      if (!arvore.some((t) => t.tipo === categoria && t.grupos.includes(grupo))) {
        return res.status(400).json({ error: `"${categoria} > ${grupo}" não existe na classificação.` });
      }
    }
    await repo.salvarDePara(chave, { descricao: String(descricao).trim(), categoria: grupo ? categoria : null, grupo: grupo || null }, req.sscropUsuario);
    cache = null;
    return res.json({ ok: true, chave, categoria: grupo ? categoria : null, grupo: grupo || null });
  }));

  // Mesmos filtros + &inicio=0&limite=50: extrato analítico, nota a nota com os itens (paginado por nota).
  router.get('/compras/analitico', exigir(async (req, res) => {
    const f = filtrosDe(req);
    const inicio = Math.max(0, Number.parseInt(req.query.inicio, 10) || 0);
    const limite = Math.min(500, Math.max(1, Number.parseInt(req.query.limite, 10) || 50));
    const notas = montarAnalitico(filtrarLinhas(await linhasDe(f), { ...f, produto: '' }));
    res.json({ total: notas.length, inicio, notas: notas.slice(inicio, inicio + limite) });
  }));
}

module.exports = { rotasCompras, periodoPadrao };
