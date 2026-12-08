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
    colheitasAtribuidas: lerAtribuicoes(env.SSCROP_COLHEITAS_ATRIBUIDAS),
    pesoArroba: Number(env.SSCROP_PESO_ARROBA) > 0 ? Number(env.SSCROP_PESO_ARROBA) : 15,
    ...(o.config || {}),
  };
  if (!o.api && (!cfg.email || !cfg.senha)) {
    throw new Error('[sscrop] configure SSCROP_EMAIL e SSCROP_SENHA no .env do portal (usuário com perfil API, Apenas Leitura).');
  }
  if (cfg.plantioDesde && !/^\d{4}-\d{2}-\d{2}$/.test(cfg.plantioDesde)) {
    throw new Error('[sscrop] SSCROP_PLANTIO_DESDE deve estar no formato AAAA-MM-DD.');
  }
  return cfg;
}

module.exports = { lerConfig, lerFiltros, lerAtribuicoes };
