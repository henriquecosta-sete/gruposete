'use strict';
/**
 * Sincronização SSCrop → banco do portal (escopo: lavoura).
 *
 * Ordem: fazendas, safras, culturas, cultivos + talhões, plantios.
 * Cada recurso é uma carga completa (os cadastros são pequenos) e registra uma linha em sscrop_execucoes.
 * Se um recurso falhar, os outros seguem; o que falhou não marca nada como excluído.
 *
 * Variedade: a API não tem campo de variedade. Ela vem da semente aplicada no talhão, ou seja, das aplicações
 * de insumo (relatório agro_input_applications) cuja categoria é de sementes. A subcategoria da semente é a variedade.
 */

const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);
const dec = (v) => (v == null || v === '' ? null : String(v));
const int = (v) => (v == null || v === '' ? null : Number(v));
const txt = (v, max = 255) => (v == null ? null : String(v).trim().slice(0, max));
const data = (v) => (v ? String(v).slice(0, 10) : null);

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

function criarSincronizador({ api, repo, cfg = {}, logger = console }) {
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

  async function cargaCompleta(caminho, tabela, mapear, marca) {
    let n = 0;
    for await (const pagina of api.paginar(caminho)) {
      n += await repo.gravar(tabela, pagina.map((r) => mapear(r)), marca);
    }
    await repo.marcarExcluidos(tabela, marca);
    return n;
  }

  // Sem filtro, /crop_activities só devolve os cultivos da safra padrão. Por isso a busca é safra por safra
  // (filters[n_crop_id]), mais uma chamada sem filtro para não perder cultivos de safras fora da lista.
  async function cultivos(marca) {
    const safras = await api.listarTudo('/crops');
    const consultas = [...safras.map((s) => ({ filters: { n_crop_id: s.id } })), {}];
    let n = 0;
    for (const params of consultas) {
      for await (const pagina of api.paginar('/crop_activities', { params })) {
        n += await repo.gravar('sscrop_cultivos', pagina.map(MAPAS.cultivo), marca);
        const talhoes = pagina.flatMap((c) => (c.agro_plots || []).map((t) => MAPAS.talhao(t, c.id)));
        await repo.gravar('sscrop_talhoes', talhoes, marca);
      }
    }
    await repo.marcarExcluidos('sscrop_cultivos', marca);
    await repo.marcarExcluidos('sscrop_talhoes', marca);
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
  async function colheitas(marca) {
    const atribuidas = cfg.colheitasAtribuidas || {};
    const tipos = Object.keys(atribuidas).length ? [1, 2, 3] : [1, 2];
    let n = 0;
    for (const tipo of tipos) {
      const paginas = api.paginar('/reports/production_moves', { params: { filters: { n_type_move: tipo } } });
      for await (const pagina of paginas) {
        const linhas = pagina
          .filter((r) => Number(r.type_move) === tipo)
          .filter((r) => atribuidas[r.id] || ([1, 2].includes(tipo) && r.agro_plot_id != null))
          .map((r) => (atribuidas[r.id] ? { ...MAPAS.colheita(r), talhao_id: atribuidas[r.id] } : MAPAS.colheita(r)));
        n += await repo.gravar('sscrop_colheitas', linhas, marca);
      }
    }
    await repo.marcarExcluidos('sscrop_colheitas', marca);
    return n;
  }

  async function rodar() {
    const marca = new Date().toISOString();
    const resultados = [];
    resultados.push(await executar('fazendas', () => cargaCompleta('/farms', 'sscrop_fazendas', MAPAS.fazenda, marca)));
    resultados.push(await executar('safras', () => cargaCompleta('/crops', 'sscrop_safras', MAPAS.safra, marca)));
    resultados.push(await executar('culturas', () => cargaCompleta('/agro_activities', 'sscrop_culturas', MAPAS.cultura, marca)));
    resultados.push(await executar('cultivos', () => cultivos(marca)));
    resultados.push(await executar('plantios', () => plantios(marca)));
    resultados.push(await executar('colheitas', () => colheitas(marca)));
    return resultados;
  }

  /** Roda a sincronização; se já houver uma em andamento, devolve a mesma promessa. */
  function sincronizar() {
    if (!emAndamento) emAndamento = rodar().finally(() => { emAndamento = null; });
    return emAndamento;
  }

  return { sincronizar, emAndamento: () => Boolean(emAndamento) };
}

module.exports = { criarSincronizador, criarFiltroSemente, MAPAS };
