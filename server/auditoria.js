'use strict';
/**
 * Auditoria de insumos: notas fiscais de compra de um fornecedor (pelo CNPJ) × recebimentos de insumos lançados na
 * SSCrop (entrada física no estoque). O recebimento aponta o item da compra (lançamento de despesa da pessoa, com o
 * CNPJ) e traz o nº da nota em "documento do recebimento"; o cruzamento é nota a nota por esse número. O nome do
 * emitente no receptor pode ser outro que o da pessoa na SSCrop (ex.: notas da Mosaic, pessoa "STRATOS LTDA", mesmo
 * CNPJ): vale o CNPJ.
 */

const { natureza } = require('./cfop');

const so = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const semZeros = (v) => so(v).replace(/^0+(?=\d)/, '');
const norm = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Números de nota citados no documento do recebimento ("14872/14873", "NF 000123") → ['14872', '14873']. */
const numerosDoc = (doc) => String(doc || '').split(/[^\d]+/).filter(Boolean).map(semZeros);

/** Quantidade do item na unidade do estoque: tonelada vira kg; as outras ficam como estão. */
function quantidadeEstoque(qtd, unidade) {
  const n = Number(qtd) || 0;
  return /^(T|TO|TON|TONS|TONELADAS?)$/i.test(String(unidade || '').trim()) ? { qtd: n * 1000, un: 'kg' } : { qtd: n, un: String(unidade || '').toLowerCase() || '' };
}

const TOLERANCIA = 0.5; // diferença menor que meia unidade (balança) conta como igual

/**
 * notas: [{ chave, numero, serie, emissao, fornecedor, fornecedor_doc, destinatario, valor_total }]
 * itens: [{ nota_chave, descricao, cfop, unidade, quantidade, valor_total }]
 * recebimentos: os do fornecedor [{ id, data, insumo, fornecedor, fazenda, safra, ponto_estoque, doc_recebimento, quantidade, quantidade_origem }]
 * → { linhas, sem_nota, totais }
 */
function cruzarInsumos({ notas, itens, recebimentos }) {
  const itensDa = new Map();
  for (const i of itens) { if (!itensDa.has(i.nota_chave)) itensDa.set(i.nota_chave, []); itensDa.get(i.nota_chave).push(i); }

  // recebimentos por nº de nota (um recebimento pode citar várias notas)
  const porNumero = new Map();
  for (const r of recebimentos) for (const n of numerosDoc(r.doc_recebimento)) { if (!porNumero.has(n)) porNumero.set(n, []); porNumero.get(n).push(r); }

  const usados = new Set();
  const linhas = notas.map((n) => {
    const its = itensDa.get(n.chave) || [];
    const cfops = [...new Set(its.map((i) => so(i.cfop)).filter(Boolean))];
    const nat = natureza(cfops[0], 'nfe');
    let qtd = 0; let un = '';
    for (const i of its) { const q = quantidadeEstoque(i.quantidade, i.unidade); qtd += q.qtd; un = un || q.un; }
    const recs = porNumero.get(semZeros(n.numero)) || [];
    recs.forEach((r) => usados.add(r.id));
    const conjunto = recs.some((r) => numerosDoc(r.doc_recebimento).length > 1);
    const recebido = recs.reduce((a, r) => a + (Number(r.quantidade) || 0), 0);
    const diferenca = recs.length ? recebido - qtd : null;
    const situacao = !recs.length ? 'sem_recebimento' : conjunto ? 'conjunto' : Math.abs(diferenca) <= TOLERANCIA ? 'ok' : 'diferenca';
    return {
      chave: n.chave, numero: n.numero, serie: n.serie, emissao: n.emissao, emitente: n.fornecedor, destinatario: n.destinatario,
      valor: Number(n.valor_total) || 0, produtos: [...new Set(its.map((i) => i.descricao).filter(Boolean))],
      cfop: cfops.join(', '), natureza: nat.grupo, compra: nat.financeiro !== false, quantidade: qtd, unidade: un,
      recebido: recs.length ? recebido : null, diferenca, situacao,
      recebimentos: recs.map((r) => ({ id: r.id, data: r.data, quantidade: Number(r.quantidade) || 0, quantidade_origem: r.quantidade_origem == null ? null : Number(r.quantidade_origem),
        insumo: r.insumo, ponto_estoque: r.ponto_estoque, fazenda: r.fazenda, safra: r.safra, documento: r.doc_recebimento })),
    };
  });
  const semNota = recebimentos.filter((r) => !usados.has(r.id)).map((r) => ({
    id: r.id, data: r.data, insumo: r.insumo, fornecedor: r.fornecedor, quantidade: Number(r.quantidade) || 0, documento: r.doc_recebimento,
    documento_tipo: r.doc_recebimento_tipo, ponto_estoque: r.ponto_estoque, fazenda: r.fazenda, safra: r.safra,
  }));

  const soma = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
  const compras = linhas.filter((l) => l.compra);
  const pend = compras.filter((l) => l.situacao === 'sem_recebimento');
  const dif = compras.filter((l) => l.situacao === 'diferenca');
  const totais = {
    notas: compras.length, quantidade: soma(compras, (l) => l.quantidade), valor: soma(compras, (l) => l.valor),
    recebido: soma(compras, (l) => l.recebido), pendentes: pend.length, quantidade_pendente: soma(pend, (l) => l.quantidade), valor_pendente: soma(pend, (l) => l.valor),
    diferencas: dif.length, quantidade_diferenca: soma(dif, (l) => l.diferenca),
    outras: linhas.length - compras.length, sem_nota: semNota.length, quantidade_sem_nota: soma(semNota, (r) => r.quantidade),
    unidade: compras.find((l) => l.unidade)?.unidade || '',
  };
  return { linhas, sem_nota: semNota, totais };
}

/**
 * Compras de insumo do fornecedor (itens dos lançamentos): quanto foi comprado, quanto já entrou no estoque (os
 * recebimentos do item) e o saldo a receber.
 */
function resumoCompras(compras, recebimentos) {
  return compras.map((c) => {
    const recs = recebimentos.filter((r) => String(r.item_id) === String(c.id));
    const recebido = recs.reduce((a, r) => a + (Number(r.quantidade) || 0), 0);
    const comprado = Number(c.quantidade) || 0;
    return { id: c.id, lancamento_id: c.lancamento_id, data: c.data, documento: c.doc_numero, insumo: c.insumo, safra: c.safra, fazenda: c.fazenda,
      comprado, valor: Number(c.valor) || 0, moeda: Number(c.cotacao) > 1 ? 'US$' : 'R$', valor_brl: (Number(c.valor) || 0) * (Number(c.cotacao) > 1 ? Number(c.cotacao) : 1), recebido, saldo: comprado - recebido, recebimentos: recs.length };
  });
}

module.exports = { cruzarInsumos, resumoCompras, numerosDoc, quantidadeEstoque, norm, so };
