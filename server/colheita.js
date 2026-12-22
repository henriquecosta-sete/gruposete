'use strict';
/**
 * Gestão à vista da colheita: o raio-x de quanto já foi colhido, por cultura e por variedade.
 *
 * Área colhida: o gestor informa no portal, talhão a talhão, quantos hectares já colheu (a SSCrop não tem
 * esse dado). "Concluir" marca o talhão inteiro como colhido.
 *
 * Situação do talhão:
 * - colhido: concluído pelo gestor;
 * - em colheita: tem área colhida informada ou carga lançada na SSCrop, e não foi concluído;
 * - não iniciado: sem área informada e sem carga.
 *
 * Áreas (ha): plantado = área plantada (ou do talhão, sem plantio lançado); colhido = Σ área colhida
 * (limitada à área do talhão); a colher = plantado − colhido.
 * Produtividade = produção dos talhões com área colhida ÷ área colhida (média ponderada). Também sai a dos
 * talhões concluídos, que já não muda. Talhão com carga e sem área informada fica fora da produtividade e
 * aparece no aviso `talhoes_sem_area`.
 * Por variedade: talhão com mais de uma variedade divide área e produção pela área plantada de cada uma.
 */

const { unidadeDa } = require('./produtividade');
const { nomeCurto } = require('./lavouras');

const arred = (v, casas = 2) => {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
};


const SEM_PLANTIO = '(sem plantio lançado)';

function novoGrupo(base) {
  return {
    ...base,
    talhoes: 0, talhoes_concluidos: 0, talhoes_em_colheita: 0, talhoes_sem_area: 0,
    plantado: 0, colhido: 0, colhido_concluidos: 0,
    producao_kg: 0, producao_colhida_kg: 0, producao_concluidos_kg: 0, cargas: 0,
  };
}

function somar(g, t, fatia = 1) {
  g.talhoes += 1;
  g.plantado += t.area_base * fatia;
  g.colhido += t.area_colhida * fatia;
  g.producao_kg += t.producao_kg * fatia;
  g.cargas += t.cargas;
  if (t.area_colhida > 0) g.producao_colhida_kg += t.producao_kg * fatia;
  if (t.situacao === 'colhido') {
    g.talhoes_concluidos += 1;
    g.colhido_concluidos += t.area_colhida * fatia;
    g.producao_concluidos_kg += t.producao_kg * fatia;
  } else if (t.situacao === 'em colheita') {
    g.talhoes_em_colheita += 1;
  }
  if (t.producao_kg > 0 && !(t.area_colhida > 0)) g.talhoes_sem_area += 1;
}

function fechar(g, opcoes) {
  const u = unidadeDa(g.cultura, opcoes);
  const produtividade = (kg, area) => (area > 0 && kg > 0 ? arred(kg / area / u.kg) : null);
  return {
    ...g,
    plantado: arred(g.plantado),
    colhido: arred(g.colhido),
    a_colher: arred(Math.max(0, g.plantado - g.colhido)),
    pct_colhido: g.plantado > 0 ? arred((g.colhido / g.plantado) * 100, 1) : 0,
    producao_kg: arred(g.producao_kg),
    producao_unidades: arred(g.producao_kg / u.kg),
    produtividade: produtividade(g.producao_colhida_kg, g.colhido),
    produtividade_concluidos: produtividade(g.producao_concluidos_kg, g.colhido_concluidos),
    peso_medio_carga: g.cargas > 0 ? arred(g.producao_kg / g.cargas, 0) : null,
    unidade: u.sigla,
  };
}

/**
 * @param talhoes   `talhoes` de montarProdutividade (área, produção, cargas e variedades por talhão)
 * @param registros linhas de sscrop_talhoes_colheita (área colhida e conclusão informadas no portal)
 * @param opcoes    unidades e filtros da gestão à vista: `variedade` (nome), `talhao` (id) e `pivo` + `pivoFazenda`
 *                  (nome curto: "Pivô 6" junta "Pivô 06 CZ 47B91" e "Pivô 06 IPRO OLIMPO", que na SSCrop são talhões
 *                  separados, um por variedade). Com variedade, só entram os talhões que a têm e, nos talhões com mais
 *                  de uma, só a parte dela (rateio pela área plantada).
 */
function montarColheita(talhoes, registros, opcoes = {}) {
  const porId = new Map(registros.map((r) => [String(r.talhao_id), r]));
  const nomesVar = (t) => (t.variedades.length ? t.variedades : [{ nome: SEM_PLANTIO, area: t.area_base }]);
  const filtrados = talhoes
    .filter((t) => !opcoes.talhao || String(t.talhao_id) === String(opcoes.talhao))
    .filter((t) => !opcoes.pivo || (nomeCurto(t.talhao) === opcoes.pivo && (!opcoes.pivoFazenda || t.fazenda === opcoes.pivoFazenda)))
    .filter((t) => !opcoes.variedade || nomesVar(t).some((v) => v.nome === opcoes.variedade));
  const lista = filtrados.map((t) => {
    const r = porId.get(String(t.talhao_id));
    const concluido = Boolean(r && Number(r.concluido) === 1);
    const informada = r && r.area_colhida != null ? Number(r.area_colhida) : null;
    const areaColhida = concluido ? t.area_base : Math.min(Math.max(informada || 0, 0), t.area_base);
    const situacao = concluido ? 'colhido' : areaColhida > 0 || t.producao_kg > 0 ? 'em colheita' : 'nao iniciado';
    return {
      ...t, area_colhida: areaColhida, area_informada: informada, concluido, situacao,
      atualizado_em: r ? r.atualizado_em : null, atualizado_por: r ? r.atualizado_por : null,
      apontamentos: r ? Number(r.apontamentos) || 0 : 0,
    };
  });

  const culturas = new Map();
  const variedades = new Map();
  for (const t of lista) {
    const cultura = t.cultura || '(sem cultura)';
    if (!culturas.has(cultura)) culturas.set(cultura, { ...novoGrupo({ cultura }), safras: new Set() });
    const gc = culturas.get(cultura);
    const vars = nomesVar(t);
    const total = vars.reduce((s, v) => s + (v.area || 0), 0);
    const fatiaDe = (v) => (total > 0 ? (v.area || 0) / total : 1 / vars.length);
    // Filtro por variedade: a cultura soma só a parte da variedade escolhida.
    somar(gc, t, opcoes.variedade ? vars.filter((v) => v.nome === opcoes.variedade).reduce((s, v) => s + fatiaDe(v), 0) : 1);
    if (t.safra) gc.safras.add(t.safra);

    const escolhidas = opcoes.variedade ? vars.filter((v) => v.nome === opcoes.variedade) : vars;
    for (const v of escolhidas) {
      const chave = `${cultura}|${v.nome}`;
      if (!variedades.has(chave)) variedades.set(chave, novoGrupo({ cultura, variedade: v.nome }));
      somar(variedades.get(chave), t, fatiaDe(v));
    }
  }

  const porCultura = [...culturas.values()]
    .map((g) => fechar({ ...g, safras: [...g.safras].sort() }, opcoes))
    .sort((a, b) => b.plantado - a.plantado);
  const porVariedade = [...variedades.values()]
    .map((g) => fechar(g, opcoes))
    .sort((a, b) => String(a.cultura).localeCompare(String(b.cultura)) || (b.produtividade ?? -1) - (a.produtividade ?? -1) || b.plantado - a.plantado);

  const ordem = { 'em colheita': 0, colhido: 1, 'nao iniciado': 2 };
  const u = (t) => unidadeDa(t.cultura, opcoes);
  return {
    culturas: porCultura,
    variedades: porVariedade,
    talhoes: lista
      .map((t) => ({
        talhao_id: t.talhao_id, talhao: nomeCurto(t.talhao), talhao_completo: t.talhao_completo ?? t.talhao, fazenda: t.fazenda, safra: t.safra,
        cultura: t.cultura, variedades: t.variedades.map((v) => v.nome),
        area: arred(t.area_base), area_colhida: arred(t.area_colhida), area_informada: t.area_informada,
        pct_colhido: t.area_base > 0 ? arred((t.area_colhida / t.area_base) * 100, 1) : 0,
        cargas: t.cargas, producao_kg: t.producao_kg,
        produtividade: t.area_colhida > 0 && t.producao_kg > 0 ? arred(t.producao_kg / t.area_colhida / u(t).kg) : null,
        unidade: u(t).sigla, primeira_carga: t.primeira_carga, ultima_carga: t.ultima_carga,
        situacao: t.situacao, concluido: t.concluido, atualizado_em: t.atualizado_em, atualizado_por: t.atualizado_por,
        apontamentos: t.apontamentos,
      }))
      .sort((a, b) => ordem[a.situacao] - ordem[b.situacao] || String(a.cultura).localeCompare(String(b.cultura))
        || String(a.talhao_completo).localeCompare(String(b.talhao_completo), 'pt-BR', { numeric: true })),
  };
}

module.exports = { montarColheita, nomeCurto };
