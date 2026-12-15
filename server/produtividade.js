'use strict';
/**
 * Produtividade: cruza o plantio (área e variedade, de montarLavouras) com a colheita (peso líquido por talhão).
 *
 * - Produção do talhão: soma do peso líquido das cargas que saíram dele (bruto − tara − descontos), em kg.
 * - Área: a área plantada com semente da cultura. Sem plantio lançado, usa a área do talhão (`base: 'talhao'`).
 * - Unidade: @ (15 kg) para algodão; sc (60 kg) para as demais culturas. Sempre também em kg/ha.
 * - Por variedade: talhão com uma variedade → toda a produção vai para ela. Com mais de uma, a produção é
 *   dividida pela área plantada de cada variedade (`rateado: true`).
 * - Resumos (cultura, variedade, fazenda) consideram só talhões com colheita: produção somada ÷ área somada.
 */

const arred = (v, casas = 2) => {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
};
const num = (v) => (v == null || v === '' ? 0 : Number(v));
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function unidadeDa(cultura, { pesoSaca = 60, pesoArroba = 15 } = {}) {
  return /algod/.test(normalizar(cultura)) ? { sigla: '@', kg: pesoArroba } : { sigla: 'sc', kg: pesoSaca };
}

/** Calcula kg/ha e unidade/ha a partir de produção (kg) e área (ha). */
function indicadores(producaoKg, area, unidade) {
  const kgHa = area > 0 ? producaoKg / area : null;
  return {
    producao_kg: arred(producaoKg),
    producao_unidades: arred(producaoKg / unidade.kg),
    kg_ha: kgHa == null ? null : arred(kgHa),
    produtividade: kgHa == null ? null : arred(kgHa / unidade.kg),
    unidade: unidade.sigla,
  };
}

function montarProdutividade(lavouras, colheitas, opcoes = {}) {
  const porTalhao = new Map(colheitas.map((c) => [String(c.talhao_id), c]));

  const talhoes = lavouras.map((l) => {
    const c = porTalhao.get(String(l.talhao_id));
    const unidade = unidadeDa(l.cultura, opcoes);
    const base = l.area_plantada > 0 ? 'plantada' : 'talhao';
    const area = base === 'plantada' ? l.area_plantada : l.area_talhao;
    const producaoKg = c ? num(c.peso_liquido) : 0;
    return {
      talhao_id: l.talhao_id,
      talhao: l.talhao,
      talhao_completo: l.talhao_completo ?? l.talhao,
      fazenda: l.fazenda,
      safra: l.safra,
      cultura: l.cultura,
      variedades: l.variedades.filter((v) => v.area_plantada > 0).map((v) => ({ nome: v.nome, area: v.area_plantada })),
      area_talhao: l.area_talhao,
      area_plantada: l.area_plantada,
      area_base: arred(area, 4),
      base,
      data_plantio: l.data_plantio,
      colhido: producaoKg > 0,
      // Colheita é do talhão inteiro; se a semente lançada cobre bem menos que o talhão, a produtividade sai inflada.
      plantio_parcial: producaoKg > 0 && base === 'plantada' && l.area_plantada < l.area_talhao * 0.9,
      cargas: c ? Number(c.cargas) : 0,
      primeira_carga: c ? c.primeira_carga : null,
      ultima_carga: c ? c.ultima_carga : null,
      producao_bruta_kg: c ? arred(num(c.peso_bruto)) : 0,
      ...indicadores(producaoKg, producaoKg > 0 ? area : 0, unidade),
    };
  });

  // ---- resumos (só talhões colhidos)
  const grupos = { cultura: new Map(), variedade: new Map(), fazenda: new Map(), safra: new Map() };
  const somar = (mapa, chave, base, area, kg) => {
    const g = mapa.get(chave) || { ...base, talhoes: 0, area: 0, producao_kg: 0, rateado: false };
    g.talhoes += 1;
    g.area += area;
    g.producao_kg += kg;
    mapa.set(chave, g);
    return g;
  };
  for (const t of talhoes) {
    if (!t.colhido) continue;
    const cultura = t.cultura || '(sem cultura)';
    somar(grupos.cultura, cultura, { cultura }, t.area_base, t.producao_kg);
    somar(grupos.fazenda, `${cultura}|${t.fazenda}`, { cultura, fazenda: t.fazenda }, t.area_base, t.producao_kg);
    somar(grupos.safra, `${cultura}|${t.safra}`, { cultura, safra: t.safra }, t.area_base, t.producao_kg);

    const vars = t.variedades;
    if (vars.length === 0) {
      somar(grupos.variedade, `${cultura}|`, { cultura, variedade: '(sem plantio lançado)' }, t.area_base, t.producao_kg);
    } else {
      const areaVars = vars.reduce((s, v) => s + v.area, 0);
      for (const v of vars) {
        const fatia = areaVars > 0 ? v.area / areaVars : 1 / vars.length;
        const g = somar(grupos.variedade, `${cultura}|${v.nome}`, { cultura, variedade: v.nome }, t.area_base * fatia, t.producao_kg * fatia);
        if (vars.length > 1) g.rateado = true;
        if (t.plantio_parcial) g.plantio_parcial = true;
      }
    }
  }
  const fechar = (mapa) => [...mapa.values()]
    .map((g) => ({ ...g, area: arred(g.area, 4), ...indicadores(g.producao_kg, g.area, unidadeDa(g.cultura, opcoes)) }))
    .sort((a, b) => String(a.cultura).localeCompare(String(b.cultura)) || (b.produtividade ?? -1) - (a.produtividade ?? -1));

  const colhidos = talhoes.filter((t) => t.colhido);
  return {
    talhoes: talhoes.sort((a, b) => Number(b.colhido) - Number(a.colhido)
      || String(a.cultura).localeCompare(String(b.cultura))
      || (b.produtividade ?? -1) - (a.produtividade ?? -1)),
    por_cultura: fechar(grupos.cultura),
    por_variedade: fechar(grupos.variedade),
    por_fazenda: fechar(grupos.fazenda),
    por_safra: fechar(grupos.safra),
    resumo: {
      talhoes: talhoes.length,
      talhoes_colhidos: colhidos.length,
      area_colhida: arred(colhidos.reduce((s, t) => s + t.area_base, 0), 4),
      area_plantada: arred(talhoes.reduce((s, t) => s + t.area_plantada, 0), 4),
      cargas: colhidos.reduce((s, t) => s + t.cargas, 0),
      talhoes_sem_plantio: colhidos.filter((t) => t.base === 'talhao').length,
      talhoes_plantio_parcial: colhidos.filter((t) => t.plantio_parcial).length,
    },
  };
}

module.exports = { montarProdutividade, unidadeDa };
