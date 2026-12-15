'use strict';
/** Configuração do módulo, lida do .env do portal (ou de opcoes.env / opcoes.config). */

/** "n_category_id=10&g_initial_date=2025-07-01" → { n_category_id: '10', g_initial_date: '2025-07-01' } */
function lerFiltros(texto) {
  const filtros = {};
  for (const [k, v] of new URLSearchParams(String(texto || '').trim())) {
    const nome = k.replace(/^filters\[(.+)\]$/, '$1');
    if (nome && v !== '') filtros[nome] = v;
  }
  return filtros;
}

/** "346818=30799, 400100=30805" → { '346818': 30799, '400100': 30805 } (id do lançamento → id do talhão) */
function lerAtribuicoes(texto) {
  const mapa = {};
  for (const par of String(texto || '').split(/[,;\s]+/).filter(Boolean)) {
    const [mov, talhao] = par.split(/[=:]/).map((x) => x.trim());
    if (/^\d+$/.test(mov || '') && /^\d+$/.test(talhao || '')) mapa[mov] = Number(talhao);
  }
  return mapa;
}

function lerConfig(o = {}) {
  const env = { ...process.env, ...(o.env || {}) };
  const lista = (v) => String(v || '').split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  const cfg = {
    url: env.SSCROP_URL || 'https://app.sscrop.com',
    email: env.SSCROP_EMAIL || '',
    senha: env.SSCROP_SENHA || '',
    intervaloHoras: Math.max(1, Number(env.SSCROP_INTERVALO_HORAS) || 6),
    categoriasSemente: lista(env.SSCROP_CATEGORIAS_SEMENTE),
    plantioDesde: String(env.SSCROP_PLANTIO_DESDE || '').trim(),
    filtrosPlantio: lerFiltros(env.SSCROP_FILTROS_PLANTIO),
    culturasIgnorar: lista(env.SSCROP_CULTURAS_IGNORAR),
    termosCobertura: String(env.SSCROP_TERMOS_COBERTURA || '').split(/[,;]+/).map((s) => s.trim()).filter(Boolean),
    sementesCobertura: lista(env.SSCROP_SEMENTES_COBERTURA),
    sementesCultura: lista(env.SSCROP_SEMENTES_CULTURA),
    pesoSaca: Number(env.SSCROP_PESO_SACA) > 0 ? Number(env.SSCROP_PESO_SACA) : 60,
    // Filtros que a tela abre selecionados. Vazios: safra e fazenda marcadas como padrão na SSCrop e a cultura
    // com mais área plantada nelas.
    safraPadrao: String(env.SSCROP_SAFRA_PADRAO || '').trim(),
    fazendaPadrao: String(env.SSCROP_FAZENDA_PADRAO || '').trim(),
    culturaPadrao: String(env.SSCROP_CULTURA_PADRAO || '').trim(),
    colheitasAtribuidas: lerAtribuicoes(env.SSCROP_COLHEITAS_ATRIBUIDAS),
    // Carga do dia a dia: movimentos de produção dos últimos N dias. A carga completa roda a cada N horas.
    janelaDias: Number(env.SSCROP_JANELA_DIAS) > 0 ? Number(env.SSCROP_JANELA_DIAS) : 120,
    completaHoras: Number(env.SSCROP_COMPLETA_HORAS) > 0 ? Number(env.SSCROP_COMPLETA_HORAS) : 24,
    pesoArroba: Number(env.SSCROP_PESO_ARROBA) > 0 ? Number(env.SSCROP_PESO_ARROBA) : 15,
    // Notas de compra (tela Compras): notas emitidas a partir desta data; o XML de cada NF-e é baixado uma vez.
    notasDesde: String(env.SSCROP_NOTAS_DESDE || '2025-07-01').trim(),
    // SENAR descontado no resumo financeiro do contrato, em % do valor (0,2% = 0.2).
    senarPct: env.SSCROP_SENAR_PCT != null && env.SSCROP_SENAR_PCT !== '' && Number(env.SSCROP_SENAR_PCT.replace(',', '.')) >= 0
      ? Number(env.SSCROP_SENAR_PCT.replace(',', '.')) : 0.2,
    ...(o.config || {}),
  };
  if (!o.api && (!cfg.email || !cfg.senha)) {
    throw new Error('[sscrop] configure SSCROP_EMAIL e SSCROP_SENHA no .env do portal (usuário com perfil API, Apenas Leitura).');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cfg.notasDesde)) {
    throw new Error('[sscrop] SSCROP_NOTAS_DESDE deve estar no formato AAAA-MM-DD.');
  }
  if (cfg.plantioDesde && !/^\d{4}-\d{2}-\d{2}$/.test(cfg.plantioDesde)) {
    throw new Error('[sscrop] SSCROP_PLANTIO_DESDE deve estar no formato AAAA-MM-DD.');
  }
  return cfg;
}

module.exports = { lerConfig, lerFiltros, lerAtribuicoes };
