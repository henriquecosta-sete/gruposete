'use strict';
/** Rotas da tela Contratos: contratos de venda da SSCrop com entrega e recebimento. */

const { montarContratos, filtrarContratos, compensarEntregas } = require('../contratos');
const { filtrosPadrao, produtoDaCultura } = require('../padrao');
const algodao = require('../algodao');
const simulador = require('../colheita-simulador');
const { cotacaoDolarAoVivo } = require('../cambio');
const graos = require('../colheita-graos');

const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const numero = (v, min, max) => (v == null || v === '' ? null : (Number.isFinite(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : NaN));

const SITUACOES = ['ativos', 'finalizados', 'todos'];
const ordenar = (lista) => [...new Set(lista.map((x) => String(x || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

function rotasContratos(router, { repo, cfg, classificar, rota, podeVerContratos }) {
  // Valores e clientes são informação comercial: a tela e as rotas só abrem para quem tem permissão.
  const exigir = (fn) => rota(async (req, res) => {
    if (!(await podeVerContratos(req.sscropUsuario))) return res.status(403).json({ error: 'Sem permissão para ver os contratos.' });
    return fn(req, res);
  });

  router.get('/contratos/filtros', exigir(async (req, res) => {
    const linhas = await repo.contratosVenda();
    const fazendas = ordenar(linhas.map((l) => l.fazenda));
    // Safras da mais nova para a mais antiga ("Safra 26/27" antes de "Safra 25/26").
    const safras = ordenar(linhas.map((l) => l.safra)).reverse();
    const produtos = ordenar(linhas.map((l) => l.produto));
    // Mesmo critério da tela Lavouras (safra atual, fazenda padrão, cultura plantada), pelo nome: o contrato da
    // SSCrop traz safra, fazenda e produto só como texto. Nome sem contrato correspondente fica em "Todas".
    const p = await filtrosPadrao({ repo, cfg, classificar });
    const se = (lista, nome) => (nome && lista.includes(String(nome).trim()) ? String(nome).trim() : '');
    res.json({
      situacoes: SITUACOES,
      safras,
      fazendas,
      produtos,
      padrao: {
        situacao: 'ativos',
        safras: se(safras, p.safra?.nome) ? [String(p.safra.nome).trim()] : [],
        fazenda: se(fazendas, p.fazenda?.nome),
        produto: produtoDaCultura(p.cultura?.nome, produtos),
      },
    });
  }));

  // ?situacao=ativos|finalizados|todos&safra=Safra 26/27,Safra 25/26&fazenda=...&produto=...&busca=...
  //  &cliente=...&corretora=... (filtros por clique nos resumos)
  router.get('/contratos', exigir(async (req, res) => {
    const { situacao, safra, fazenda, produto, busca, cliente, corretora } = req.query;
    const filtros = {
      situacao: SITUACOES.includes(situacao) ? situacao : 'ativos',
      safras: String(safra || '').split(',').map((x) => x.trim()).filter(Boolean),
      fazenda: String(fazenda || '').trim(),
      produto: String(produto || '').trim(),
      busca: String(busca || '').slice(0, 100),
      cliente: String(cliente || '').trim().slice(0, 255),
      corretora: String(corretora || '').trim().slice(0, 255),
    };
    const linhas = filtrarContratos(compensarEntregas(await repo.contratosVenda()), filtros);
    const r = montarContratos(linhas, { pesoSaca: cfg.pesoSaca, pesoArroba: cfg.pesoArroba, senarPct: cfg.senarPct, cotacoes: await repo.cotacoesDolar() });
    const liberados = await repo.contratosLiberados();
    res.json({ ...r, contratos: r.contratos.map((c) => ({ ...c, liberado_entrega: liberados.has(Number(c.id)) })) });
  }));

  // { contrato_id, liberado }: liberado para entrega (o romaneio, na pesagem de saída, lista só os liberados)
  router.post('/contratos/liberado', exigir(async (req, res) => {
    const id = Number(req.body?.contrato_id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Contrato inválido.' });
    await repo.salvarContratoLiberado(id, Boolean(req.body?.liberado), req.sscropUsuario);
    res.json({ ok: true, liberado: Boolean(req.body?.liberado) });
  }));

  // ------------------------------------------------------------ gestão do algodão (server/algodao.js)
  // Talhões dos cultivos de algodão da safra × contratos de pluma/caroço da mesma safra (pelo nome) × compras fixadas.
  async function dadosAlgodao(safraIdPedida) {
    const f = await repo.filtros({ culturasIgnorar: cfg.culturasIgnorar });
    const cultura = f.culturas.find((c) => /algod/i.test(c.nome));
    if (!cultura) return { erro: 'Não há cultivo de algodão na SSCrop.' };
    const todos = (await repo.dadosLavouras({ culturaId: cultura.id, culturasIgnorar: cfg.culturasIgnorar })).talhoes;
    const safrasMap = new Map();
    for (const t of todos) if (!safrasMap.has(Number(t.safra_id))) safrasMap.set(Number(t.safra_id), { id: Number(t.safra_id), nome: t.safra });
    const safras = [...safrasMap.values()].sort((a, b) => String(b.nome).localeCompare(String(a.nome), 'pt-BR'));
    const padrao = safras.find((x) => /26\/27/.test(x.nome)) || safras[0];
    const safra = safrasMap.get(Number(safraIdPedida)) || padrao;
    if (!safra) return { erro: 'Não há talhões de algodão.' };
    const talhoes = todos.filter((t) => Number(t.safra_id) === safra.id)
      .map((t) => ({ talhao_id: Number(t.talhao_id), talhao: t.talhao, area: Number(t.area_talhao) || 0, fazenda: t.fazenda, cultivo: t.cultivo }))
      .sort((a, b) => String(a.talhao).localeCompare(String(b.talhao), 'pt-BR', { numeric: true }));
    const linhas = filtrarContratos(compensarEntregas(await repo.contratosVenda()), { situacao: 'todos', safras: [safra.nome] })
      .filter((l) => /algod|caro/i.test(String(l.produto || '')));
    const cotacoes = await repo.cotacoesDolar();
    let ice, cessoes;
    const { contratos, dolar, hoje } = montarContratos(linhas, { pesoSaca: cfg.pesoSaca, pesoArroba: cfg.pesoArroba, senarPct: cfg.senarPct, cotacoes });
    const parametros = (await repo.algodaoParametros(safra.id)) || algodao.PADRAO;
    const ids = talhoes.map((t) => t.talhao_id);
    const volume = algodao.montarVolume(talhoes, contratos, { parametros, produtividades: await repo.algodaoProdutividades(ids), fora: await repo.algodaoTalhoesFora(ids), mesesEntrega: await repo.algodaoTalhoesMes(ids), mesesRecebimento: await repo.algodaoTalhoesMes(ids, 'recebimento') });
    const doCasamento = algodao.contratosDoCasamento(contratos, await repo.contratosMes(), await repo.contratosDistribuicao(), await repo.contratosValor(),
      { precos: await repo.contratosPreco(), ice: (ice = await repo.algodaoIce()).curva, senarPct: cfg.senarPct, cessoes: (cessoes = await repo.contratosCessao()), prazos: await repo.contratosPrazo(), fixacoes: await repo.contratosFixacaoBrl() });
    const compras = await repo.comprasFixadas(safra.id);
    // o casamento do algodão só conta as compras de algodão (as outras culturas aparecem na lista, filtráveis)
    const doAlgodao = compras.filter((c) => /algod/i.test(c.cultura || 'Algodão'));
    const culturasCompra = [...new Set(['Algodão', ...f.culturas.map((c) => c.nome).filter((n) => !/abertura|mix/i.test(n))])];
    return { hoje, dolar, safras, safra, cultura: { id: cultura.id, nome: cultura.nome }, culturas_compra: culturasCompra, fazendas: [...new Set(talhoes.map((t) => t.fazenda))],
      volume, contratos: doCasamento, finalizados: contratos.filter((c) => c.finalizado).length, compras,
      // id em número, como em `contratos` (o Postgres devolve BIGINT em texto; a tela casa os dois pelo id)
      contratos_volume: contratos.filter((c) => !c.finalizado).map((c) => ({ id: Number(c.id), unidade: c.unidade, vendido: c.vendido, entregue: c.entregue, finalizado: c.finalizado,
        documento: c.documento, cliente: c.cliente, moeda: c.moeda, valor: c.valor, preco: c.preco, cessao: cessoes.get(Number(c.id)) || null })),
      cenario_fora: await (async () => { const f = await repo.algodaoCenarioFora(safra.id); return { contratos: [...f.contratos], compras: [...f.compras] }; })(),
      casamento: algodao.montarCasamento(algodao.partesDosContratos(doCasamento), doAlgodao, { cotacoes, hoje }), parametros_salvos: parametros,
      // formação de preço: curva ICE (cents/lb) e SENAR
      ice: { curva: Object.fromEntries(ice.curva), atualizado_em: ice.atualizado_em }, senar_pct: cfg.senarPct,
      // dólar futuro (B3) e PTAX, para a tela converter o R$ de cada mês pelo dólar do mês
      cotacoes_dolar: cotacoes.map((c) => ({ codigo: c.codigo, tipo: c.tipo, vencimento: String(c.vencimento).slice(0, 10), valor: Number(c.valor), referencia: String(c.referencia || '').slice(0, 10) })) };
  }

  // ------------------------------------------------------------------ Simulação dos grãos
  const GRAO = /soja|milho|feij|sorgo|trigo|arroz|girassol|gergelim/i;
  const COBERTURA = /milheto|aveia|centeio|crotal|braqui|brach|capim|nabo|cobertura|mistura de sementes/;
  const semAcento = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // produto do contrato ("Milho em Grãos") × cultura ("Milho"): pela primeira palavra
  const mesmoGrao = (produto, cultura) => semAcento(produto).split(/\s+/)[0] === semAcento(cultura).split(/\s+/)[0];

  /** Safras e culturas de grãos com talhões ativos; talhões (área, plantio da SSCrop) e contratos a entregar em sacas. */
  async function dadosGraos(safraIdPedida, culturaIdPedida) {
    const f = await repo.filtros({ culturasIgnorar: cfg.culturasIgnorar });
    const culturasGrao = f.culturas.filter((c) => GRAO.test(c.nome) && !/algod|abertura|mix/i.test(c.nome));
    if (!culturasGrao.length) return { erro: 'Não há cultura de grãos na SSCrop.' };
    const todos = [];
    for (const cu of culturasGrao) {
      const d = await repo.dadosLavouras({ culturaId: cu.id, culturasIgnorar: cfg.culturasIgnorar });
      for (const t of d.talhoes) todos.push({ ...t, plantios: d.plantios.filter((p) => Number(p.talhao_id) === Number(t.talhao_id)) });
    }
    const safrasMap = new Map();
    for (const t of todos) if (!safrasMap.has(Number(t.safra_id))) safrasMap.set(Number(t.safra_id), { id: Number(t.safra_id), nome: t.safra });
    const safras = [...safrasMap.values()].sort((a, b) => String(b.nome).localeCompare(String(a.nome), 'pt-BR'));
    const p = await filtrosPadrao({ repo, cfg, classificar });
    const safra = safrasMap.get(Number(safraIdPedida)) || safras.find((x) => x.id === Number(p.safra?.id)) || safras.find((x) => /26\/27/.test(x.nome)) || safras[0];
    if (!safra) return { erro: 'Não há talhões de grãos.' };
    const daSafra = todos.filter((t) => Number(t.safra_id) === safra.id);
    const culturas = culturasGrao.filter((c) => daSafra.some((t) => Number(t.cultura_id) === Number(c.id))).map((c) => ({ id: Number(c.id), nome: c.nome }));
    const cultura = culturas.find((c) => c.id === Number(culturaIdPedida)) || culturas.find((c) => /soja/i.test(c.nome)) || culturas[0];
    if (!cultura) return { erro: 'Não há talhões de grãos nesta safra.' };
    // plantio da cultura: a variedade com o nome do grão ("SEMENTE DE SOJA ..."); sem ela, o que não é cobertura
    // (milheto, aveia, centeio... entram semanas antes e adiantariam a colheita)
    const palavra = semAcento(cultura.nome).split(/\s+/)[0];
    const doGrao = (pl) => {
      const nome = pl.filter((x) => semAcento(x.variedade).includes(palavra));
      return nome.length ? nome : pl.filter((x) => !COBERTURA.test(semAcento(x.variedade)));
    };
    const talhoes = daSafra.filter((t) => Number(t.cultura_id) === cultura.id).map((t) => {
      const pl = doGrao(t.plantios);
      const datas = pl.map((x) => String(x.data_inicial || '').slice(0, 10)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
      return { talhao_id: Number(t.talhao_id), talhao: t.talhao, area: Number(t.area_talhao) || 0, fazenda: t.fazenda, plantio_sscrop: datas[0] || null,
        variedades: [...new Set(pl.map((x) => x.variedade).filter(Boolean))] };
    }).sort((a, b) => String(a.talhao).localeCompare(String(b.talhao), 'pt-BR', { numeric: true }));
    const linhas = filtrarContratos(compensarEntregas(await repo.contratosVenda()), { situacao: 'ativos', safras: [safra.nome] })
      .filter((l) => mesmoGrao(l.produto, cultura.nome));
    const cotacoes = await repo.cotacoesDolar();
    const { contratos } = montarContratos(linhas, { pesoSaca: cfg.pesoSaca, pesoArroba: cfg.pesoArroba, senarPct: cfg.senarPct, cotacoes });
    const bruto = new Map(linhas.map((l) => [Number(l.id), l]));
    const salvo = await repo.graosSimulador(safra.id, cultura.id);
    return {
      safras, safra, culturas, cultura, talhoes, peso_saca: cfg.pesoSaca,
      // id em número (o Postgres devolve BIGINT em texto)
      contratos: contratos.filter((c) => !c.finalizado && c.unidade === 'sc').map((c) => ({ id: Number(c.id), documento: c.documento, cliente: c.cliente, produto: c.produto,
        vendido: c.vendido, entregue: c.entregue, a_entregar: c.a_entregar, preco: c.preco, moeda: c.moeda, valor: c.valor,
        // a SSCrop não tem data de entrega no contrato: o vencimento (financeiro) vira a sugestão
        vencimento: String(bruto.get(Number(c.id))?.vencimento || '').slice(0, 10) || null })),
      config: salvo ? salvo.config : null, atualizado_em: salvo ? salvo.atualizado_em : null, atualizado_por: salvo ? salvo.atualizado_por : null,
    };
  }

  router.get('/contratos/graos', exigir(async (req, res) => {
    const r = await dadosGraos(req.query.safra_id, req.query.cultura_id);
    if (r.erro) return res.status(404).json({ error: r.erro });
    return res.json(r);
  }));

  // { safra_id, cultura_id, config }
  router.post('/contratos/graos/simulador', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.safra_id)) || !Number.isInteger(Number(b.cultura_id))) return res.status(400).json({ error: 'Safra ou cultura inválida.' });
    const v = graos.validarConfig(b.config);
    if (v.erro) return res.status(400).json({ error: v.erro });
    await repo.salvarGraosSimulador(Number(b.safra_id), Number(b.cultura_id), v.config, req.sscropUsuario);
    return res.json({ ok: true, config: v.config });
  }));

  // Cotação do dólar ao vivo (comercial, PTAX e futuro B3). Guardada 1 minuto (com ou sem falha), para a tela aberta
  // em várias máquinas não consultar as fontes a cada atualização. Fonte fora do ar: vale a última leitura boa dela
  // (até 6 horas), marcada com `guardada_em`.
  let dolarCache = null;
  const ultimaBoa = {};
  router.get('/contratos/dolar', exigir(async (req, res) => {
    if (dolarCache && Date.now() - dolarCache.em <= 60e3) return res.json(dolarCache.r);
    const r = await cotacaoDolarAoVivo();
    for (const k of ['comercial', 'futuro', 'ptax']) {
      if (!r[k].erro) ultimaBoa[k] = { em: Date.now(), v: r[k] };
      else if (ultimaBoa[k] && Date.now() - ultimaBoa[k].em < 6 * 3600e3) {
        const v = ultimaBoa[k].v;
        r[k] = Array.isArray(v) ? v : { ...v, guardada_em: new Date(ultimaBoa[k].em).toISOString(), erro_agora: r[k].erro };
      }
    }
    dolarCache = { em: Date.now(), r };
    return res.json(r);
  }));

  router.get('/contratos/algodao', exigir(async (req, res) => {
    const r = await dadosAlgodao(req.query.safra_id);
    if (r.erro) return res.status(404).json({ error: r.erro });
    return res.json(r);
  }));

  // { safra_id, produtividade, rendimento_pluma, rendimento_caroco, peso_rolinho (kg de caroço por rolinho; opcional) }
  router.post('/contratos/algodao/parametros', exigir(async (req, res) => {
    const b = req.body || {};
    const p = { produtividade: numero(b.produtividade, 1, 1000), rendimento_pluma: numero(b.rendimento_pluma, 1, 100), rendimento_caroco: numero(b.rendimento_caroco, 0, 100),
      peso_rolinho: numero(b.peso_rolinho, 1, 20000) };
    if (!Number.isInteger(Number(b.safra_id)) || Object.values(p).some(Number.isNaN)) return res.status(400).json({ error: 'Parâmetros inválidos (peso do rolinho: 1 a 20.000 kg).' });
    await repo.salvarAlgodaoParametros(Number(b.safra_id), p, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { safra_id, talhao_id, produtividade | null (volta à padrão) }
  // simulador da colheita: configuração da safra (colheita, transporte, algodoeiras) e destinos já usados na SSCrop
  router.get('/contratos/algodao/simulador', exigir(async (req, res) => {
    const safraId = Number(req.query.safra_id);
    if (!Number.isInteger(safraId)) return res.status(400).json({ error: 'Safra inválida.' });
    const ids = String(req.query.talhoes || '').split(',').map(Number).filter(Number.isInteger).slice(0, 2000);
    const salvo = await repo.algodaoSimulador(safraId);
    return res.json({ config: salvo ? salvo.config : null, atualizado_em: salvo ? salvo.atualizado_em : null, atualizado_por: salvo ? salvo.atualizado_por : null,
      destinos: await repo.algodaoDestinos(ids), plantios: await repo.algodaoPlantios(ids) });
  }));

  // { safra_id, config: { colheita, transporte, algodoeiras } }
  router.post('/contratos/algodao/simulador', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.safra_id))) return res.status(400).json({ error: 'Safra inválida.' });
    const v = simulador.validarConfig(b.config);
    if (v.erro) return res.status(400).json({ error: v.erro });
    await repo.salvarAlgodaoSimulador(Number(b.safra_id), v.config, req.sscropUsuario);
    return res.json({ ok: true, config: v.config });
  }));

  router.post('/contratos/algodao/produtividade', exigir(async (req, res) => {
    const b = req.body || {};
    const v = numero(b.produtividade, 0, 1000);
    if (!Number.isInteger(Number(b.talhao_id)) || !Number.isInteger(Number(b.safra_id)) || Number.isNaN(v)) return res.status(400).json({ error: 'Produtividade inválida (0 a 1000 @/ha).' });
    await repo.salvarAlgodaoProdutividade(Number(b.talhao_id), Number(b.safra_id), v, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { safra_id, talhoes: [id], incluido: true|false }: talhões dentro/fora do cálculo de produção
  router.post('/contratos/algodao/talhoes', exigir(async (req, res) => {
    const b = req.body || {};
    const lista = Array.isArray(b.talhoes) ? b.talhoes.map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 2000) : [];
    if (!lista.length || !Number.isInteger(Number(b.safra_id)) || typeof b.incluido !== 'boolean') return res.status(400).json({ error: 'Informe os talhões e incluido true/false.' });
    return res.json({ ok: true, talhoes: await repo.salvarAlgodaoTalhoesIncluidos(lista, Number(b.safra_id), b.incluido, req.sscropUsuario) });
  }));

  // { safra_id, meses: { talhao_id: "AAAA-MM" | null }, tipo: 'entrega' | 'recebimento' }: mês de entrega ou de recebimento
  // da pluma de cada talhão (o casamento usa o recebimento; sem ele, a entrega)
  router.post('/contratos/algodao/talhoes/mes', exigir(async (req, res) => {
    const b = req.body || {};
    const meses = b.meses && typeof b.meses === 'object' ? b.meses : null;
    const tipo = b.tipo == null ? 'entrega' : b.tipo;
    if (!meses || !Number.isInteger(Number(b.safra_id)) || !['entrega', 'recebimento'].includes(tipo) || Object.values(meses).some((m) => m && !MES.test(m))) return res.status(400).json({ error: 'Meses inválidos.' });
    return res.json({ ok: true, talhoes: await repo.salvarAlgodaoTalhoesMes(meses, Number(b.safra_id), req.sscropUsuario, tipo) });
  }));

  // { contrato_id, partes: [{ mes, fracao }] } (fração de 0 a 1; soma 1): entrega do contrato dividida em meses.
  // Uma parte só (ou nenhuma): volta a ser um mês único (o da parte, gravado como mês do contrato).
  router.post('/contratos/algodao/distribuicao', exigir(async (req, res) => {
    const b = req.body || {};
    const partes = Array.isArray(b.partes) ? b.partes.map((p) => ({ mes: String(p.mes || ''), fracao: Number(p.fracao) })).filter((p) => p.fracao > 0) : [];
    const meses = new Set(partes.map((p) => p.mes));
    const soma = partes.reduce((t, p) => t + p.fracao, 0);
    if (!Number.isInteger(Number(b.contrato_id)) || partes.some((p) => !MES.test(p.mes) || !(p.fracao <= 1)) || meses.size !== partes.length
      || partes.length > 24 || (partes.length && Math.abs(soma - 1) > 0.0005)) {
      return res.status(400).json({ error: 'Divisão inválida: meses diferentes e frações somando 100%.' });
    }
    if (partes.length <= 1) {
      await repo.salvarContratoDistribuicao(Number(b.contrato_id), [], req.sscropUsuario);
      if (partes.length === 1) await repo.salvarContratoMes(Number(b.contrato_id), partes[0].mes, b.mes_original || null, req.sscropUsuario);
    } else {
      await repo.salvarContratoDistribuicao(Number(b.contrato_id), partes, req.sscropUsuario);
    }
    return res.json({ ok: true });
  }));

  // { safra_id, tipo: 'contrato'|'compra', chaves: [id], incluido }: contratos/compras dentro/fora do cruzamento
  router.post('/contratos/algodao/cenario', exigir(async (req, res) => {
    const b = req.body || {};
    if (!['contrato', 'compra'].includes(b.tipo) || !Array.isArray(b.chaves) || !b.chaves.length || b.chaves.length > 2000
      || !Number.isInteger(Number(b.safra_id)) || typeof b.incluido !== 'boolean') return res.status(400).json({ error: 'Seleção inválida.' });
    return res.json({ ok: true, n: await repo.salvarAlgodaoCenario(Number(b.safra_id), b.tipo, b.chaves, b.incluido, req.sscropUsuario) });
  }));

  // { contrato_id, mes: "AAAA-MM" | null (volta ao original), mes_original }: só no portal, a SSCrop não muda
  router.post('/contratos/algodao/mes', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.contrato_id)) || (b.mes && !MES.test(b.mes)) || (b.mes_original && !MES.test(b.mes_original))) return res.status(400).json({ error: 'Mês inválido.' });
    await repo.salvarContratoMes(Number(b.contrato_id), b.mes || null, b.mes_original || null, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contrato_id, valor: número > 0 | null (volta ao valor da SSCrop), moeda?: 'US$'|'R$' (se outra que a da SSCrop) }: só no portal
  router.post('/contratos/algodao/valor', exigir(async (req, res) => {
    const b = req.body || {};
    const v = b.valor == null || b.valor === '' ? null : Number(b.valor);
    if (!Number.isInteger(Number(b.contrato_id)) || (v != null && !(Number.isFinite(v) && v > 0))) return res.status(400).json({ error: 'Valor inválido.' });
    if (b.moeda && !['US$', 'R$'].includes(b.moeda)) return res.status(400).json({ error: 'Moeda inválida.' });
    await repo.salvarContratoValor(Number(b.contrato_id), v, b.moeda || null, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contrato_id, linhas: [{ cessionario, valor | null }] } (ou { contrato_id, cessionario: texto }): cessão de crédito do
  // contrato, em linhas; lista vazia apaga (só no portal)
  router.post('/contratos/algodao/cessao', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.contrato_id))) return res.status(400).json({ error: 'Contrato inválido.' });
    const brutas = Array.isArray(b.linhas) ? b.linhas : b.cessionario ? [{ cessionario: b.cessionario, valor: null }] : [];
    const linhas = brutas.map((l) => ({ cessionario: String((l && l.cessionario) || '').trim().slice(0, 255),
      valor: l && l.valor != null && l.valor !== '' ? Number(l.valor) : null })).filter((l) => l.cessionario);
    if (linhas.length > 50 || linhas.some((l) => l.valor != null && !(Number.isFinite(l.valor) && l.valor > 0 && l.valor < 1e12))) {
      return res.status(400).json({ error: 'Cessão inválida.' });
    }
    await repo.salvarContratoCessao(Number(b.contrato_id), linhas, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contrato_id, quantidade: número (unidade do contrato) | null, cambio: R$/US$ }: fixação em R$ de parte do contrato
  router.post('/contratos/algodao/fixacao', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.contrato_id))) return res.status(400).json({ error: 'Contrato inválido.' });
    if (b.quantidade == null || b.quantidade === '' || Number(b.quantidade) === 0) {
      await repo.salvarContratoFixacaoBrl(Number(b.contrato_id), null, req.sscropUsuario); return res.json({ ok: true });
    }
    const fx = { quantidade: Number(b.quantidade), cambio: Number(b.cambio) };
    if (!(Number.isFinite(fx.quantidade) && fx.quantidade > 0 && fx.quantidade < 1e9) || !(Number.isFinite(fx.cambio) && fx.cambio > 0.5 && fx.cambio < 50)) {
      return res.status(400).json({ error: 'Fixação inválida.' });
    }
    await repo.salvarContratoFixacaoBrl(Number(b.contrato_id), fx, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contrato_id, de: 'AAAA-MM-DD'|null, ate: 'AAAA-MM-DD'|null, pagamento: texto|null }: prazo de entrega e pagamento (só no portal)
  router.post('/contratos/algodao/prazo', exigir(async (req, res) => {
    const b = req.body || {};
    const data = (v) => (v ? String(v) : null);
    const p = { de: data(b.de), ate: data(b.ate), pagamento: String(b.pagamento || '').trim().slice(0, 255) || null };
    if (!Number.isInteger(Number(b.contrato_id)) || [p.de, p.ate].some((v) => v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) || (p.de && p.ate && p.de > p.ate)) {
      return res.status(400).json({ error: 'Prazo inválido.' });
    }
    await repo.salvarContratoPrazo(Number(b.contrato_id), p, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { codigo: "Z27", cents: número | null }: cotação da ICE (Cotton No. 2) informada no portal
  router.post('/contratos/algodao/ice', exigir(async (req, res) => {
    const b = req.body || {};
    const v = b.cents == null || b.cents === '' ? null : Number(b.cents);
    if (!/^[HKNVZ]\d\d$/.test(String(b.codigo || '')) || (v != null && !(Number.isFinite(v) && v > 0 && v < 1000))) return res.status(400).json({ error: 'Cotação inválida.' });
    await repo.salvarAlgodaoIce(b.codigo, v, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contrato_id, tipo: 'fixado'|'simulado', cents?, base?, ice_ref?, moeda? } ou { contrato_id, limpar: true }
  router.post('/contratos/algodao/preco', exigir(async (req, res) => {
    const b = req.body || {};
    if (!Number.isInteger(Number(b.contrato_id))) return res.status(400).json({ error: 'Contrato inválido.' });
    if (b.limpar) { await repo.salvarContratoPreco(Number(b.contrato_id), null, req.sscropUsuario); return res.json({ ok: true }); }
    const n = (v) => (v == null || v === '' ? null : Number(v));
    const reg = { tipo: b.tipo, cents: n(b.cents), base: n(b.base), ice_ref: b.ice_ref || null, moeda: b.moeda || null };
    if (!['fixado', 'simulado'].includes(reg.tipo) || [reg.cents, reg.base].some((v) => v != null && !Number.isFinite(v))
      || (reg.ice_ref && !/^[HKNVZ]\d\d$/.test(reg.ice_ref)) || (reg.moeda && !['US$', 'R$'].includes(reg.moeda))) return res.status(400).json({ error: 'Formação de preço inválida.' });
    await repo.salvarContratoPreco(Number(b.contrato_id), reg, req.sscropUsuario);
    return res.json({ ok: true });
  }));

  // { contratos: [id] }: todos voltam ao mês original
  router.post('/contratos/algodao/mes/desfazer', exigir(async (req, res) => {
    res.json({ ok: true, desfeitos: await repo.desfazerContratosMes((req.body || {}).contratos) });
  }));

  // { safra_id, id?, fornecedor, mes, moeda, valor }
  router.post('/contratos/algodao/compras', exigir(async (req, res) => {
    const b = req.body || {};
    const fornecedor = String(b.fornecedor || '').trim().slice(0, 255);
    const moeda = b.moeda === 'R$' ? 'R$' : 'US$';
    const valor = numero(b.valor, 0.01, 1e12);
    if (!Number.isInteger(Number(b.safra_id)) || !fornecedor || !MES.test(String(b.mes || '')) || valor == null || Number.isNaN(valor)) {
      return res.status(400).json({ error: 'Informe fornecedor, mês e valor.' });
    }
    const cultura = String(b.cultura || 'Algodão').trim().slice(0, 60) || 'Algodão';
    // câmbio travado (R$ por US$): só para compra em US$; vazio = sem trava
    const cambio = moeda === 'US$' && b.cambio != null && b.cambio !== '' ? Number(b.cambio) : null;
    if (cambio != null && !(Number.isFinite(cambio) && cambio > 0.5 && cambio < 50)) return res.status(400).json({ error: 'Câmbio inválido.' });
    const id = await repo.salvarCompraFixada({ id: b.id ? String(b.id).slice(0, 40) : null, safraId: Number(b.safra_id), fornecedor, cultura, mes: b.mes, moeda, valor, cambio }, req.sscropUsuario);
    return res.json({ ok: true, id });
  }));

  router.post('/contratos/algodao/compras/excluir', exigir(async (req, res) => {
    await repo.excluirCompraFixada(String((req.body || {}).id || ''));
    res.json({ ok: true });
  }));
}

module.exports = { rotasContratos };
