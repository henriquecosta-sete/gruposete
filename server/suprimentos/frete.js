'use strict';

/**
 * Sugestão de frete para a proposta do fornecedor, pelo histórico de fretes pagos:
 * - NF-e de compra com frete destacado na nota (vFrete do XML) e
 * - pedidos do portal com valor de frete.
 * O frete vira % do valor dos produtos; a sugestão é a mediana desse % no grupo mais próximo que tiver histórico:
 * 1) o mesmo fornecedor (raiz do CNPJ), 2) fornecedores da mesma cidade, 3) da mesma UF.
 * Dentro do grupo, se houver pelo menos 3 compras de valor parecido (de 1/3 a 3x o valor cotado), usa só elas
 * (frete pesa menos em compra grande).
 */

const sem = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
const raizDoc = (d) => { const s = String(d || '').replace(/\D/g, ''); return s.length === 14 ? s.slice(0, 8) : s || null; };
const mediana = (xs) => { const v = [...xs].sort((a, b) => a - b); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const arred = (v, c = 2) => Math.round(v * 10 ** c) / 10 ** c;

const MINIMO = { fornecedor: 1, cidade: 2, uf: 3 };

function sugerirFrete(historico, { documento, cidade, uf, valor } = {}) {
  const raiz = raizDoc(documento);
  const cid = sem(cidade); const est = sem(uf);
  const amostras = (historico || []).map((h) => {
    const vp = Number(h.valor_produtos); const vf = Number(h.valor_frete);
    return { ...h, valor_produtos: vp, valor_frete: vf, pct: vp > 0 ? vf / vp : null, raiz: raizDoc(h.documento) };
  }).filter((h) => h.pct != null && h.valor_produtos >= 50 && h.pct > 0 && h.pct <= 0.5);
  // pedido do portal não tem cidade: usa a das notas do mesmo fornecedor
  const cidadeDe = new Map(amostras.filter((h) => h.raiz && h.cidade).map((h) => [h.raiz, h]));
  for (const h of amostras) if (!h.cidade && cidadeDe.has(h.raiz)) { h.cidade = cidadeDe.get(h.raiz).cidade; h.uf = cidadeDe.get(h.raiz).uf; }

  const grupos = [
    { nivel: 'fornecedor', descricao: 'deste fornecedor', filtro: (h) => raiz && h.raiz === raiz },
    { nivel: 'cidade', descricao: cid ? `de fornecedores de ${cidade}/${uf}` : '', filtro: (h) => cid && sem(h.cidade) === cid && sem(h.uf) === est },
    { nivel: 'uf', descricao: est ? `de fornecedores de ${uf}` : '', filtro: (h) => est && sem(h.uf) === est },
  ];
  const v = Number(valor) || 0;
  for (const g of grupos) {
    const doGrupo = amostras.filter(g.filtro);
    if (doGrupo.length < MINIMO[g.nivel]) continue;
    const parecidas = v > 0 ? doGrupo.filter((h) => h.valor_produtos >= v / 3 && h.valor_produtos <= v * 3) : [];
    const usadas = parecidas.length >= 3 ? parecidas : doGrupo;
    const pcts = usadas.map((h) => h.pct);
    const pct = mediana(pcts);
    return {
      nivel: g.nivel,
      descricao: `${usadas.length} frete(s) ${g.descricao}${usadas === parecidas ? ' em compras de valor parecido' : ''}`,
      pct: arred(pct * 100, 2),
      faixa: { min: arred(Math.min(...pcts) * 100, 2), max: arred(Math.max(...pcts) * 100, 2) },
      valor_sugerido: v > 0 ? arred(pct * v) : null,
      n: usadas.length,
      exemplos: [...usadas].sort((a, b) => String(b.data || '').localeCompare(String(a.data || ''))).slice(0, 5)
        .map((h) => ({ origem: h.origem, data: h.data, numero: h.numero, fornecedor: h.fornecedor, cidade: h.cidade || null, uf: h.uf || null,
          valor_produtos: arred(h.valor_produtos), valor_frete: arred(h.valor_frete), pct: arred(h.pct * 100, 2) })),
    };
  }
  return null;
}

module.exports = { sugerirFrete, raizDoc };
