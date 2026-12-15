'use strict';
/**
 * Filtros com que as telas abrem (o mesmo critério em todas):
 * - safra: SSCROP_SAFRA_PADRAO ou a marcada como padrão na SSCrop (a safra atual);
 * - fazenda: SSCROP_FAZENDA_PADRAO ou a marcada como padrão na SSCrop;
 * - cultura: SSCROP_CULTURA_PADRAO ou a de maior área plantada nessa safra e fazenda.
 */

const { montarLavouras } = require('./lavouras');

async function filtrosPadrao({ repo, cfg, classificar }, f) {
  const { safras, fazendas, culturas } = f || (await repo.filtros({ culturasIgnorar: cfg.culturasIgnorar }));
  const achar = (lista, configurado) => (configurado && lista.find((x) => String(x.id) === configurado))
    || lista.find((x) => Number(x.padrao) === 1) || null;
  const safra = achar(safras, cfg.safraPadrao) || safras[0] || null;
  const fazenda = achar(fazendas, cfg.fazendaPadrao);
  let cultura = cfg.culturaPadrao ? culturas.find((x) => String(x.id) === cfg.culturaPadrao) : null;
  if (!cultura && safra) {
    const dados = await repo.dadosLavouras({ safraId: safra.id, fazendaId: fazenda?.id, culturasIgnorar: cfg.culturasIgnorar });
    const { totais } = montarLavouras(dados.talhoes, dados.plantios, { classificar });
    const maior = [...(totais.por_cultura || [])].sort((a, b) => b.area_plantada - a.area_plantada)[0];
    if (maior && maior.area_plantada > 0) cultura = culturas.find((x) => x.nome === maior.cultura) || null;
  }
  return { safra: safra || null, fazenda: fazenda || null, cultura: cultura || null };
}

const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * Produto vendido que corresponde à cultura: o de mesmo nome ou o que começa pelo nome da cultura
 * ("Algodão" → "Algodão Pluma", não "Caroço de Algodão"; "Milho" → "Milho em Grãos").
 */
function produtoDaCultura(cultura, produtos) {
  const c = normalizar(cultura);
  if (!c) return '';
  const primeira = c.split(/\s+/)[0];
  return produtos.find((p) => normalizar(p) === c)
    || produtos.find((p) => normalizar(p).startsWith(c))
    || produtos.find((p) => normalizar(p).split(/\s+/)[0] === primeira)
    || '';
}

module.exports = { filtrosPadrao, produtoDaCultura };
