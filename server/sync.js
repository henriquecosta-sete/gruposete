'use strict';
/**
 * Sincronização SSCrop → banco do portal (escopo: lavoura).
 *
 * Ordem: fazendas, safras, culturas, cultivos + talhões, plantios, colheitas, contratos de venda e dólar (B3 e BCB);
 * corretoras e notas de compra numa fila própria; depois, em segundo plano, o XML das NF-e de compra (server/notas.js).
 * Cada recurso é uma carga completa (os cadastros são pequenos) e registra uma linha em sscrop_execucoes.
 * Se um recurso falhar, os outros seguem; o que falhou não marca nada como excluído.
 *
 * Variedade: a API não tem campo de variedade. Ela vem da semente aplicada no talhão, ou seja, das aplicações
 * de insumo (relatório agro_input_applications) cuja categoria é de sementes. A subcategoria da semente é a variedade.
 */

const { buscarDolar } = require('./cambio');
const { itensDaLista, itensDoXml, totaisDoXml, notaNfe, notaNfse, itemServico, linhaItem } = require('./notas');

const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);
const dec = (v) => (v == null || v === '' ? null : String(v));
const int = (v) => (v == null || v === '' ? null : Number(v));
const txt = (v, max = 255) => (v == null ? null : String(v).trim().slice(0, max));
const data = (v) => (v ? String(v).slice(0, 10) : null);

/** "U$ 29,00 - CORRETORA: BTG PACTUAL" → "BTG PACTUAL" (até o fim da linha; caixa alta). Sem o rótulo: null. */
function corretoraDe(observacoes) {
  const m = String(observacoes || '').match(/corretora\s*:\s*([^\r\n]+)/i);
  if (!m) return null;
  const nome = m[1].replace(/\s+/g, ' ').replace(/[\s.,;:-]+$/, '').trim().toUpperCase();
  return nome ? nome.slice(0, 255) : null;
}

const MAPAS = {
  fazenda: (r) => ({
    id: int(r.id), nome: txt(r.farm_name), cidade: txt(r.city), uf: txt(r.state, 10),
    padrao: bool(r.default), atualizado_api: txt(r.updated_at, 40),
  }),
  safra: (r) => ({
    id: int(r.id), nome: txt(r.crop_name), data_inicial: data(r.initial_date), data_final: data(r.final_date),
    padrao: bool(r.default), encerrada: bool(r.closed), atualizado_api: txt(r.updated_at, 40),
  }),
  cultura: (r) => ({
    id: int(r.id), nome: txt(r.agro_activity_name), unidade_base: txt(r.unit_base, 20),
    unidade_producao: txt(r.unit_production, 20), forma_producao: txt(r.production_form, 20),
    atualizado_api: txt(r.updated_at, 40),
  }),
  cultivo: (r) => ({
    id: int(r.id), fazenda_id: int(r.farm_id), safra_id: int(r.crop_id), cultura_id: int(r.agro_activity_id),
    apelido: txt(r.nick_name), area: dec(r.quantity), ativo: bool(r.active),
    participa_rateio: bool(r.cost_rate_participate), atualizado_api: txt(r.updated_at, 40),
  }),
  talhao: (r, cultivoId) => ({
    id: int(r.id), cultivo_id: int(r.crop_activity_id ?? cultivoId), nome: txt(r.agro_plot_name),
    area: dec(r.area), atualizado_api: txt(r.updated_at, 40),
  }),
  colheita: (r) => ({
    id: int(r.id), tipo: int(r.type_move), data: data(r.move_date), talhao_id: int(r.agro_plot_id),
    cultura_id: int(r.agro_activity_id), cultura: txt(r.agro_activity_name),
    peso_total: dec(r.total_weight), tara: dec(r.truck_weight), descontos: dec(r.discounts),
    diferenca_pesagem: dec(r.weighing_difference), peso_liquido: dec(r.liquid_weight),
    unidade: txt(r.unit_production, 20), forma_producao: txt(r.production_form, 20),
    destino: txt(r.destiny), ticket: txt(r.weight_ticket, 60), documento: txt(r.doc_number, 60),
    placa: txt(r.licence_plate, 20),
  }),
  contrato: (r) => ({
    id: int(r.id), venda_id: int(r.debt_credit_id), produto: txt(r.product_saled), data_contrato: data(r.contract_date),
    fazenda: txt(r.farm_name), safra: txt(r.crop_name), documento: txt(r.doc_number, 120), cliente: txt(r.person_name),
    valor: dec(r.original_price), moeda: txt(r.symbol, 10), quantidade_vendida: dec(r.saled_quantity),
    quantidade_entregue: dec(r.delivered_quantity), finalizado: bool(r.sale_contract_finalized), vencimento: data(r.due_date),
    vencimentos: Array.isArray(r.due_date_list) ? JSON.stringify(r.due_date_list) : null,
    recebidos: Array.isArray(r.paid_list) ? JSON.stringify(r.paid_list) : null,
  }),
  venda: (r) => ({
    id: int(r.id), corretora: corretoraDe(r.notes), observacoes: txt(r.notes, 4000), atualizado_api: txt(r.updated_at, 40),
  }),
  // Despesa lançada a partir de uma nota recebida: categoria/subcategoria (tipo de cada item) e a observação.
  despesaNota: (r) => ({
    id: int(r.id),
    nota_chave: r.nfe_received_id ? `nfe-${r.nfe_received_id}` : `nfse-${r.nfse_received_id}`,
    observacao: txt(r.notes, 4000),
    itens: JSON.stringify((Array.isArray(r.debt_credit_items) ? r.debt_credit_items : [])
      .map((i) => ({ tipo_id: int(i.debt_credit_type_id), quantidade: Number(i.quantity) || 0, valor: Number(i.total_price) || 0 }))),
    atualizado_api: txt(r.updated_at, 40),
  }),
  tipoDespesa: (r) => {
    // item de estoque (insumo, combustível ou outros): a unidade e o fabricante ficam no cadastro do item
    const est = r.agro_input || r.fuel || r.other_stock || null;
    // máquina / imobilizado: código (owner_id), chassi ou placa (document), ano e marca (notes)
    const maq = r.machine || null;
    return {
      id: int(r.id), nome: txt(r.debt_credit_type_name), categoria_id: int(r.parent_id), e_categoria: r.is_category ? 1 : 0,
      tipo_dc: txt(r.type_dc, 2), ativo: r.active === false ? 0 : 1,
      tipo_sistema: txt(r.system_type, 4), unidade_id: est ? int(est.unit_id) : null, fabricante: est ? txt(est.manufactor) : null,
      imobilizado: maq ? txt(maq.owner_id, 40) : null, chassi: maq ? txt(maq.document, 80) : null, ano_fabricacao: maq ? int(maq.year) : null,
      marca: maq ? txt(maq.notes) : null, tipo_maquina: maq ? txt(maq.machine_type, 4) : null,
      controla_horimetro: maq ? (maq.validate_horimetre ? 1 : 0) : null, ultimo_horimetro: maq && maq.last_horimetre != null ? dec(maq.last_horimetre) : null,
    };
  },
  unidade: (r) => ({ id: int(r.id), nome: txt(r.unit_name, 120), sigla: txt(r.short_name, 20) }),
  // Recebimento de insumo: o item da compra, a data, o ponto de estoque e o documento (nº da NF) da entrada.
  recebimentoInsumo: (r) => ({ id: int(r.id), item_id: int(r.debt_credit_item_id), data: data(r.date_receipt), ponto_estoque_id: int(r.stock_point_id),
    quantidade: dec(r.quantity), quantidade_origem: dec(r.quantity_origin), doc_tipo_id: int(r.doc_type_id), doc_numero: txt(r.doc_number, 120),
    placa: txt(r.licence_plate, 20), frete: dec(r.freight_value), valor_nf: dec(r.nfe_value) }),
  // Item do lançamento (o que o recebimento de insumo aponta): tipo (insumo), quantidade comprada e o já recebido.
  itemCompra: (i, lancamentoId) => ({ id: int(i.id), lancamento_id: int(i.debt_credit_id ?? lancamentoId), tipo_id: int(i.debt_credit_type_id),
    quantidade: dec(i.quantity), valor: dec(i.total_price), recebido: dec(i.total_agro_input_receipts) }),
  pontoEstoque: (r) => ({ id: int(r.id), nome: txt(r.stock_point_name), usado_em: txt(r.used_in, 4), proprio: r.own_stock_point === false ? 0 : 1,
    ativo: r.active === false ? 0 : 1 }),
  // Financeiro (tela Financeiro): o lançamento (despesa D ou receita C) e cada parcela, com a baixa e a conciliação.
  lancamento: (r) => ({
    id: int(r.id), tipo_dc: txt(r.type_dc, 2), data: data(r.date), fazenda_id: int(r.farm_id), safra_id: int(r.crop_id),
    pessoa_id: int(r.person_id), doc_tipo_id: int(r.doc_type_id), doc_numero: txt(r.doc_number, 120), moeda_id: int(r.currency_id),
    cotacao: r.quotation == null ? null : String(r.quotation), valor_itens: r.total_price_items == null ? null : String(r.total_price_items),
    nfe_id: int(r.nfe_received_id), nfse_id: int(r.nfse_received_id), forma_pagamento_id: int(r.payment_form_id),
    observacao: r.notes == null ? null : String(r.notes).trim().slice(0, 4000),
    itens: JSON.stringify((Array.isArray(r.debt_credit_items) ? r.debt_credit_items : [])
      .map((i) => ({ tipo_id: int(i.debt_credit_type_id), quantidade: Number(i.quantity) || 0, valor: Number(i.total_price) || 0 }))),
    atualizado_api: txt(r.updated_at, 40),
  }),
  parcela: (p) => ({
    id: int(p.id), lancamento_id: int(p.debt_credit_id), numero: txt(p.installment_number, 20), vencimento: data(p.due_date),
    valor: p.face_value == null ? null : String(p.face_value), pago: p.paid === true ? 1 : 0, data_baixa: data(p.payment_date),
    valor_pago: p.price_paid == null ? null : String(p.price_paid), conta_id: int(p.bank_count_id), conciliado: p.bank_conciled === true ? 1 : 0,
    data_conciliacao: data(p.conciliation_date), forma_pagamento_id: int(p.payment_form_id),
  }),
  contaBancaria: (r) => ({
    id: int(r.id), nome: txt(r.bank_count_name), banco: txt(r.bank_id, 20), agencia: txt(r.agency_number, 20), conta: txt(r.count_number, 40),
    fazenda: txt(r.farm_name), titular: txt(r.owner_partner), conciliada_ate: data(r.conciliated_until), ativa: r.active === false ? 0 : 1,
  }),
  pessoa: (r) => ({ id: int(r.id), nome: txt(r.person_name_br || r.person_name), documento: txt(r.doc1, 40), tipo: txt(r.person_type, 4) }),
  tipoDocumento: (r) => ({ id: int(r.id), nome: txt(r.doc_type_name) }),
  formaPagamento: (r) => ({ id: int(r.id), nome: txt(r.payment_form_name) }),
  // Parcelas da receita: baixado (pagas; em R$ pelo price_paid) e a receber (em aberto), na moeda da venda.
  financeiro: (r) => {
    const parcelas = Array.isArray(r.debt_credit_installments) ? r.debt_credit_installments : [];
    const pagas = parcelas.filter((p) => p.paid === true);
    const soma = (l, f) => l.reduce((s, p) => s + (Number(p[f]) || 0), 0);
    const datas = pagas.map((p) => String(p.payment_date || p.due_date || '').slice(0, 10)).filter(Boolean).sort();
    return {
      id: int(r.id), valor_lancado: r.total_price_items == null ? null : String(r.total_price_items),
      baixado: String(soma(pagas, 'face_value')),
      baixado_brl: String(pagas.reduce((s, p) => s + (Number(p.price_paid ?? p.face_value) || 0), 0)),
      a_receber: String(soma(parcelas.filter((p) => p.paid !== true), 'face_value')),
      parcelas: parcelas.length, parcelas_baixadas: pagas.length, ultima_baixa: datas.length ? datas[datas.length - 1] : null,
      atualizado_api: txt(r.updated_at, 40),
    };
  },
  plantio: (r) => ({
    chave: `${r.id}-${r.agro_plot_id}`,
    aplicacao_id: int(r.id), servico_id: int(r.service_id), talhao_id: int(r.agro_plot_id),
    cultivo_id: int(r.crop_activity_id), safra_id: int(r.crop_id), fazenda_id: int(r.farm_id),
    cultura_id: int(r.agro_activity_id), insumo_id: int(r.agro_input_id),
    categoria_id: int(r.category_id), categoria: txt(r.item_category),
    variedade_id: int(r.subcategory_id), variedade: txt(r.item_subcategory),
    tipo_servico: txt(r.service_type_name), numero_os: txt(r.doc_number, 60),
    data_inicial: data(r.initial_date), data_final: data(r.final_date), concluido: bool(r.done),
    area_aplicada: dec(r.area_applied), quantidade: dec(r.quantity), unidade: txt(r.unit_name, 40),
  }),
};

/**
 * Sementes: pelas categorias configuradas (ids de categoria ou subcategoria). Sem configuração, pela categoria
 * chamada exatamente "Semente(s)", para não pegar "Tratamento de Sementes".
 */
function criarFiltroSemente(ids = []) {
  const conjunto = new Set(ids.map(String));
  if (conjunto.size) return (r) => conjunto.has(String(r.category_id)) || conjunto.has(String(r.subcategory_id));
  return (r) => /^\s*sementes?\s*$/i.test(String(r.item_category || ''));
}

function criarSincronizador({ api, repo, cfg = {}, logger = console, cambio = buscarDolar }) {
  let emAndamento = null;

  async function executar(recurso, fn) {
    const exec = await repo.iniciarExecucao(recurso);
    try {
      const registros = await fn();
      await repo.finalizarExecucao(exec, 'ok', registros);
      return { recurso, status: 'ok', registros };
    } catch (e) {
      logger.error?.(`[sscrop] falha ao sincronizar ${recurso}: ${e.message}`);
      await repo.finalizarExecucao(exec, 'erro', 0, e.message);
      return { recurso, status: 'erro', erro: e.message };
    }
  }

  async function cargaCompleta(caminho, tabela, mapear, marca, params = {}) {
    let n = 0;
    for await (const pagina of api.paginar(caminho, { params })) {
      n += await repo.gravar(tabela, pagina.map((r) => mapear(r)), marca);
    }
    await repo.marcarExcluidos(tabela, marca);
    return n;
  }

  // Sem filtro, /crop_activities só devolve os cultivos da safra padrão. Por isso a busca é safra por safra
  // (filters[n_crop_id]), mais uma chamada sem filtro para não perder cultivos de safras fora da lista.
  // Carga do dia a dia: só as safras em andamento (não encerradas, com período a até 1 ano de hoje); a carga
  // completa (uma vez por dia) passa por todas.
  async function cultivos(marca, completa) {
    const todas = await api.listarTudo('/crops');
    const hoje = new Date();
    const dia = (d) => d.toISOString().slice(0, 10);
    const de = dia(new Date(hoje.getTime() - 365 * 864e5));
    const ate = dia(new Date(hoje.getTime() + 365 * 864e5));
    const emAndamento = (s) => !bool(s.closed) && String(s.final_date || '9999') >= de && String(s.initial_date || '0000') <= ate;
    const safras = completa ? todas : todas.filter(emAndamento);
    const consultas = [...safras.map((s) => ({ filters: { n_crop_id: s.id } })), {}];
    let n = 0;
    for (const params of consultas) {
      for await (const pagina of api.paginar('/crop_activities', { params })) {
        n += await repo.gravar('sscrop_cultivos', pagina.map(MAPAS.cultivo), marca);
        const talhoes = pagina.flatMap((c) => (c.agro_plots || []).map((t) => MAPAS.talhao(t, c.id)));
        await repo.gravar('sscrop_talhoes', talhoes, marca);
      }
    }
    if (completa) {
      await repo.marcarExcluidos('sscrop_cultivos', marca);
      await repo.marcarExcluidos('sscrop_talhoes', marca);
    } else {
      // Só o que pertence às safras consultadas pode ser dado como excluído (ids inteiros, vindos da API).
      const ids = safras.map((s) => Number(s.id)).filter(Number.isInteger);
      if (ids.length) {
        const lista = ids.join(', ');
        await repo.marcarExcluidos('sscrop_cultivos', marca, { sql: `safra_id IN (${lista})`, params: [] });
        await repo.marcarExcluidos('sscrop_talhoes', marca, {
          sql: `cultivo_id IN (SELECT id FROM sscrop_cultivos WHERE safra_id IN (${lista}))`, params: [],
        });
      }
    }
    return n;
  }

  async function plantios(marca) {
    const ehSemente = criarFiltroSemente(cfg.categoriasSemente || []);
    const desde = cfg.plantioDesde || '';
    const filters = { ...(cfg.filtrosPlantio || {}) };
    if (desde) filters.g_initial_date = desde;

    let n = 0;
    let lidas = 0;
    const paginas = api.paginar('/reports/agro_input_applications', {
      params: { filters },
      chave: (r) => `${r.id}-${r.agro_plot_id}`,
    });
    for await (const pagina of paginas) {
      lidas += pagina.length;
      const linhas = pagina
        .filter((r) => ehSemente(r) && r.agro_plot_id != null && (!desde || String(r.initial_date || '') >= desde))
        .map(MAPAS.plantio);
      n += await repo.gravar('sscrop_plantios', linhas, marca);
    }
    await repo.marcarExcluidos('sscrop_plantios', marca, desde ? { sql: 'data_inicial >= ?', params: [desde] } : null);
    logger.info?.(`[sscrop] plantios: ${lidas} aplicações lidas, ${n} de sementes gravadas.`);
    return n;
  }

  // Colheita = movimentos de produção que saem da lavoura: tipo 1 (lavoura → cliente) e 2 (lavoura → estoque).
  // SSCROP_COLHEITAS_ATRIBUIDAS ("idLançamento=idTalhão") conta como colheita do talhão um lançamento feito com
  // outro tipo ou sem talhão (ex.: romaneio lançado como estoque → cliente, mas que saiu direto da lavoura).
  //
  // Carga do dia a dia: só os movimentos dos últimos SSCROP_JANELA_DIAS (120) dias (filters[g_move_date]); o que é
  // mais antigo fica como está. Carga completa: todo o histórico. Tipo 3 (estoque → cliente) só interessa pelos
  // lançamentos atribuídos: se já estão no banco, a busca fica no intervalo de datas deles.
  async function colheitas(marca, completa) {
    const atribuidas = cfg.colheitasAtribuidas || {};
    const idsAtribuidos = Object.keys(atribuidas);
    const desde = completa ? null : new Date(Date.now() - (cfg.janelaDias || 120) * 864e5).toISOString().slice(0, 10);
    const filtrosTipo = { 1: {}, 2: {} };
    if (idsAtribuidos.length) {
      const conhecidas = await repo.datasColheitas(idsAtribuidos);
      filtrosTipo[3] = conhecidas.length === idsAtribuidos.length
        ? { g_move_date: conhecidas.reduce((a, b) => (a < b ? a : b)), l_move_date: conhecidas.reduce((a, b) => (a > b ? a : b)) }
        : {};
    }
    let n = 0;
    for (const [tipoTexto, extra] of Object.entries(filtrosTipo)) {
      const tipo = Number(tipoTexto);
      const filters = { n_type_move: tipo, ...extra };
      if (desde && (!filters.g_move_date || filters.g_move_date < desde)) {
        filters.g_move_date = desde;
        if (filters.l_move_date && filters.l_move_date < desde) continue; // atribuídos antigos: já estão no banco
      }
      for await (const pagina of api.paginar('/reports/production_moves', { params: { filters } })) {
        const linhas = pagina
          .filter((r) => Number(r.type_move) === tipo)
          .filter((r) => atribuidas[r.id] || ([1, 2].includes(tipo) && r.agro_plot_id != null))
          .map((r) => (atribuidas[r.id] ? { ...MAPAS.colheita(r), talhao_id: atribuidas[r.id] } : MAPAS.colheita(r)));
        n += await repo.gravar('sscrop_colheitas', linhas, marca);
      }
    }
    await repo.marcarExcluidos('sscrop_colheitas', marca, desde ? { sql: 'data >= ?', params: [desde] } : null);
    return n;
  }

  // Corretora (observações das vendas em /debt_credits), o financeiro (parcelas baixadas e a receber) e as despesas
  // lançadas a partir das notas recebidas (classificação da tela Compras). A lista traz despesas e receitas juntas (~20 mil lançamentos,
  // ignora filtros de tipo/id): a carga completa lê tudo; a do dia a dia só o que mudou desde a última vez
  // (filters[g_updated_at], com 2 dias de folga). Guarda só as receitas (type_dc C).
  async function corretoras(marca, completa) {
    const vazio = repo.financeiroVendasVazio ? await repo.financeiroVendasVazio() : false;
    const ultima = completa || vazio ? null : await repo.ultimaExecucaoOk('corretoras');
    const desde = ultima ? new Date(new Date(ultima).getTime() - 2 * 864e5).toISOString().slice(0, 10) : null;
    const params = desde ? { filters: { g_updated_at: desde } } : {};
    let n = 0;
    for await (const pagina of api.paginar('/debt_credits', { params })) {
      const receitas = pagina.filter((r) => r.type_dc === 'C');
      n += await repo.gravar('sscrop_vendas_corretora', receitas.map(MAPAS.venda), marca);
      await repo.gravar('sscrop_vendas_financeiro', receitas.map(MAPAS.financeiro), marca);
      // Despesas lançadas a partir das notas recebidas: classificação da tela Compras.
      const despesas = pagina.filter((r) => r.type_dc === 'D' && (r.nfe_received_id || r.nfse_received_id));
      await repo.gravar('sscrop_despesas_notas', despesas.map(MAPAS.despesaNota), marca);
      // Financeiro: todos os lançamentos e as parcelas; parcela que sumiu de um lançamento atualizado fica excluída.
      const lancs = pagina.filter((r) => r && r.id != null);
      await repo.gravar('sscrop_lancamentos', lancs.map(MAPAS.lancamento), marca);
      await repo.gravar('sscrop_itens_compra', lancs.flatMap((r) => (Array.isArray(r.debt_credit_items) ? r.debt_credit_items : []).map((i) => MAPAS.itemCompra(i, r.id))), marca);
      await repo.gravar('sscrop_lancamentos_parcelas', lancs.flatMap((r) => (Array.isArray(r.debt_credit_installments) ? r.debt_credit_installments : [])
        .map((p) => MAPAS.parcela({ ...p, debt_credit_id: p.debt_credit_id ?? r.id }))), marca);
      const ids = lancs.map((r) => Number(r.id)).filter(Number.isInteger);
      if (ids.length) await repo.marcarExcluidos('sscrop_lancamentos_parcelas', marca, { sql: `lancamento_id IN (${ids.join(',')})`, params: [] });
      if (ids.length) await repo.marcarExcluidos('sscrop_itens_compra', marca, { sql: `lancamento_id IN (${ids.join(',')})`, params: [] });
    }
    if (!desde) {
      await repo.marcarExcluidos('sscrop_lancamentos', marca);
      await repo.marcarExcluidos('sscrop_lancamentos_parcelas', marca);
      await repo.marcarExcluidos('sscrop_itens_compra', marca);
      await repo.marcarExcluidos('sscrop_vendas_corretora', marca);
      await repo.marcarExcluidos('sscrop_vendas_financeiro', marca);
      await repo.marcarExcluidos('sscrop_despesas_notas', marca);
    }
    return n;
  }

  // Notas de compra emitidas desde SSCROP_NOTAS_DESDE (filters[g_emission_date]; /nfe_receiveds não aceita o filtro
  // por updated_at, então a lista vem inteira a cada carga). Itens: da lista, só nas notas cujo XML ainda não foi lido.
  async function gravarNotasDesde(desde, marca) {
    const comXml = await repo.notasComXml();
    let n = 0;
    for await (const pagina of api.paginar('/nfe_receiveds', { params: { filters: { g_emission_date: desde } } })) {
      const pares = pagina.map((r) => [r, notaNfe(r)]).filter(([, nota]) => nota && nota.emissao >= desde);
      n += await repo.gravar('sscrop_notas_compra', pares.map(([, nota]) => nota), marca);
      const itens = pares.filter(([, nota]) => !comXml.has(nota.chave))
        .flatMap(([r, nota]) => itensDaLista(r.items).map((it) => linhaItem(nota.chave, it, 'lista')));
      await repo.gravar('sscrop_notas_itens', itens, marca);
    }
    for await (const pagina of api.paginar('/nfse_receiveds', { params: { filters: { g_emission_date: desde } } })) {
      const pares = pagina.map((r) => [r, notaNfse(r)]).filter(([, nota]) => nota && nota.emissao >= desde);
      n += await repo.gravar('sscrop_notas_compra', pares.map(([, nota]) => nota), marca);
      await repo.gravar('sscrop_notas_itens', pares.map(([r, nota]) => linhaItem(nota.chave, itemServico(r, nota), 'nfse')), marca);
    }
    return n;
  }
  async function notasCompra(marca) {
    const desde = cfg.notasDesde || '2025-07-01';
    const n = await gravarNotasDesde(desde, marca);
    await repo.marcarExcluidos('sscrop_notas_compra', marca, { sql: 'emissao >= ?', params: [desde] });
    return n;
  }

  /**
   * Só as notas de compra emitidas nos últimos `dias` (a nota que chegou no receptor depois da sincronização do dia):
   * grava sem marcar as outras como excluídas. Usado pela busca de notas do pedido direto.
   */
  async function notasRecentes(dias = 3) {
    const desde = new Date(Date.now() - dias * 86400000).toISOString().slice(0, 10);
    return gravarNotasDesde(desde, new Date().toISOString());
  }

  // XML das NF-e de compra, uma nota por vez, em segundo plano (não segura a sincronização). Para no primeiro erro
  // que não seja 404 (rede, limite): continua na próxima sincronização.
  let xmlEmAndamento = null;
  async function baixarXmls() {
    const desde = cfg.notasDesde || '2025-07-01';
    let n = 0;
    for (;;) {
      const pendentes = await repo.notasSemXml(desde, 50);
      if (!pendentes.length) return n;
      for (const nota of pendentes) {
        let xml;
        try {
          xml = await api.get(`/nfe_receiveds/${nota.id_sscrop}/download.xml`);
        } catch (e) {
          if (e.status === 404) { await repo.marcarXml(nota.chave, 'indisponivel'); continue; }
          throw e;
        }
        const texto = typeof xml === 'string' ? xml : '';
        const itens = itensDoXml(texto);
        if (itens.length) {
          await repo.gravar('sscrop_notas_itens', itens.map((it) => linhaItem(nota.chave, it, 'xml')), new Date().toISOString());
          await repo.marcarXml(nota.chave, 'ok', totaisDoXml(texto));
          n += 1;
        } else {
          await repo.marcarXml(nota.chave, 'vazio');
        }
      }
    }
  }
  // Notas lidas antes do histórico de fretes: baixa o XML de novo só para os totais (frete, produtos, entrega).
  async function lerFretesXml() {
    const desde = cfg.notasDesde || '2025-07-01';
    let n = 0;
    for (;;) {
      const pendentes = await repo.notasSemFrete(desde, 50);
      if (!pendentes.length) return n;
      for (const nota of pendentes) {
        let xml;
        try {
          xml = await api.get(`/nfe_receiveds/${nota.id_sscrop}/download.xml`);
        } catch (e) {
          if (e.status === 404) { await repo.gravarTotaisXml(nota.chave, { valor_frete: null, valor_produtos: null }); continue; }
          throw e;
        }
        await repo.gravarTotaisXml(nota.chave, totaisDoXml(typeof xml === 'string' ? xml : '') || { valor_frete: null, valor_produtos: null });
        n += 1;
      }
    }
  }
  function iniciarXmls() {
    if (!xmlEmAndamento) {
      xmlEmAndamento = executar('xml das notas', async () => (await baixarXmls()) + (await lerFretesXml())).finally(() => { xmlEmAndamento = null; });
    }
    return xmlEmAndamento;
  }

  /** Carga completa se a última foi há mais de SSCROP_COMPLETA_HORAS (24) horas (ou nunca rodou). */
  async function precisaCompleta() {
    const ultima = await repo.ultimaExecucaoOk('carga completa');
    if (!ultima) return true;
    return Date.now() - new Date(ultima).getTime() > (cfg.completaHoras || 24) * 3600e3;
  }

  /**
   * Duas filas em paralelo (o cliente da API intercala as requisições sem passar dos limites):
   * - cadastros: fazendas, safras, culturas, cultivos, contratos e dólar;
   * - relatórios (1 a cada 5 s): plantios e colheitas.
   */
  async function rodar({ completa } = {}) {
    const marca = new Date().toISOString();
    const modoCompleto = completa ?? (await precisaCompleta());
    logger.info?.(`[sscrop] sincronização ${modoCompleto ? 'completa' : 'do dia a dia'}.`);

    const cadastros = async () => {
      const r = [];
      r.push(await executar('fazendas', () => cargaCompleta('/farms', 'sscrop_fazendas', MAPAS.fazenda, marca)));
      r.push(await executar('safras', () => cargaCompleta('/crops', 'sscrop_safras', MAPAS.safra, marca)));
      r.push(await executar('culturas', () => cargaCompleta('/agro_activities', 'sscrop_culturas', MAPAS.cultura, marca)));
      r.push(await executar('cultivos', () => cultivos(marca, modoCompleto)));
      // Sem sale_contract_finalized a SSCrop devolve só os ativos; "all" traz também os finalizados.
      r.push(await executar('contratos', () => cargaCompleta('/sale_contracts', 'sscrop_contratos_venda', MAPAS.contrato, marca,
        { sale_contract_finalized: 'all' })));
      // Recebimentos de insumos (tela Auditoria): ~3 mil, 200 por página, sem filtro: vem tudo.
      r.push(await executar('recebimentos de insumos', () => cargaCompleta('/agro_input_receipts', 'sscrop_recebimentos_insumos', MAPAS.recebimentoInsumo, marca)));
      // Dólar futuro (B3) e PTAX (BCB), para os contratos em US$. Se falhar, ficam as cotações da última vez.
      r.push(await executar('dolar', async () => {
        const n = await repo.gravar('sscrop_dolar', await cambio(), marca);
        await repo.marcarExcluidos('sscrop_dolar', marca);
        return n;
      }));
      return r;
    };
    const relatorios = async () => [
      await executar('plantios', () => plantios(marca)),
      await executar('colheitas', () => colheitas(marca, modoCompleto)),
    ];
    // Terceira fila: a lista de lançamentos é longa e não pode atrasar os cadastros.
    const lancamentos = async () => [
      await executar('tipos de despesa', () => tiposDespesa(marca)),
      await executar('cadastros do financeiro', async () => {
        let n = 0;
        for (const [ep, tabela, mapa] of [['/bank_counts', 'sscrop_contas_bancarias', MAPAS.contaBancaria], ['/people', 'sscrop_pessoas', MAPAS.pessoa],
          ['/doc_types', 'sscrop_tipos_documento', MAPAS.tipoDocumento], ['/payment_forms', 'sscrop_formas_pagamento', MAPAS.formaPagamento],
          ['/units', 'sscrop_unidades', MAPAS.unidade], ['/stock_points', 'sscrop_pontos_estoque', MAPAS.pontoEstoque]]) {
          for await (const pagina of api.paginar(ep)) n += await repo.gravar(tabela, pagina.map(mapa), marca);
          await repo.marcarExcluidos(tabela, marca);
        }
        return n;
      }),
      await executar('corretoras', () => corretoras(marca, modoCompleto)),
      await executar('notas de compra', () => notasCompra(marca)),
    ];
    const [a, b, c] = await Promise.all([cadastros(), relatorios(), lancamentos()]);
    const resultados = [...a, ...b, ...c];
    if (modoCompleto && resultados.every((r) => r.status === 'ok')) {
      await executar('carga completa', async () => resultados.length);
    }
    if (cfg.baixarXml !== false) iniciarXmls().catch(() => {}); // segundo plano
    return resultados;
  }

  // Cadastro de produtos (tipos de despesa: insumos, combustível, outros itens de estoque) e as unidades deles.
  async function tiposDespesa(marca) {
    let n = 0;
    for await (const pagina of api.paginar('/debt_credit_types')) n += await repo.gravar('sscrop_tipos_despesa', pagina.map(MAPAS.tipoDespesa), marca);
    await repo.marcarExcluidos('sscrop_tipos_despesa', marca);
    return n;
  }
  let produtosEmAndamento = null;
  /** Só o cadastro de produtos e as unidades (botão "Atualizar produtos" de Suprimentos); uma de cada vez. */
  function atualizarProdutos() {
    if (!produtosEmAndamento) {
      produtosEmAndamento = (async () => {
        const marca = new Date().toISOString();
        let n = 0;
        for await (const pagina of api.paginar('/units')) n += await repo.gravar('sscrop_unidades', pagina.map(MAPAS.unidade), marca);
        await repo.marcarExcluidos('sscrop_unidades', marca);
        return executar('tipos de despesa', () => tiposDespesa(marca));
      })().finally(() => { produtosEmAndamento = null; });
    }
    return produtosEmAndamento;
  }

  /**
   * Roda a sincronização; se já houver uma em andamento, devolve a mesma promessa.
   * { completa: true } força a carga completa; sem opção, ela roda uma vez por dia.
   */
  function sincronizar(opcoes) {
    if (!emAndamento) emAndamento = rodar(opcoes).finally(() => { emAndamento = null; });
    return emAndamento;
  }

  return { sincronizar, notasRecentes, atualizarProdutos, emAndamento: () => Boolean(emAndamento), iniciarXmls, xmlEmAndamento: () => Boolean(xmlEmAndamento) };
}

module.exports = { criarSincronizador, criarFiltroSemente, corretoraDe, MAPAS };
