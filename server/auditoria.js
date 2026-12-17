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
  return /^(T|TN|TNS|TO|TON|TONS|TONELADAS?)$/i.test(String(unidade || '').trim()) ? { qtd: n * 1000, un: 'kg' } : { qtd: n, un: String(unidade || '').toLowerCase() || '' };
}

const TOLERANCIA = 0.5; // diferença menor que meia unidade (balança) conta como igual
const LIMITE_UNIDADE = 0.2; // diferença acima de 20%: as unidades não batem (caixa × litro, saco × kg): conferir à mão

/**
 * Recebido na unidade da nota: recebimento lançado em toneladas para nota em kg (ou o contrário) é convertido
 * (razão perto de 1.000 ou de 1/1.000).
 */
function ajustarEscala(recebido, qtd) {
  if (!qtd || !recebido) return { recebido, escala: null };
  const r = recebido / qtd;
  if (Math.abs(r / 1000 - 1) < 0.05) return { recebido: recebido / 1000, escala: 'recebimento em kg, nota em t' };
  if (Math.abs(r * 1000 - 1) < 0.05) return { recebido: recebido * 1000, escala: 'recebimento em t, nota em kg' };
  return { recebido, escala: null };
}

/**
 * notas: [{ chave, numero, serie, emissao, fornecedor, fornecedor_doc, destinatario, valor_total }]
 * itens: [{ nota_chave, descricao, cfop, unidade, quantidade, valor_total }]
 * recebimentos: os do fornecedor [{ id, item_id, data, insumo, fornecedor, fazenda, safra, ponto_estoque, doc_recebimento, quantidade, quantidade_origem }]
 * lancamentos: despesas lançadas a partir das notas [{ nfe_id, item_id, tipo_sistema, tipo_nome }] (tipo_sistema I = insumo)
 * → { linhas, sem_nota, totais }
 *
 * Situação: ok | diferenca (quantidade) | unidade (não dá para comparar: conferir) | conjunto (um recebimento, várias
 * NFs) | sem_recebimento (nota de compra sem entrada no estoque: o alerta) | nao_insumo (lançada como despesa que não
 * é insumo: não entra em estoque). A nota também conta como recebida quando o recebimento aponta o item da despesa
 * lançada a partir dela, mesmo com outro nº no documento.
 */
function cruzarInsumos({ notas, itens, recebimentos, lancamentos = [] }) {
  const lancDa = new Map();
  for (const l of lancamentos) { const k = String(l.nfe_id); if (!lancDa.has(k)) lancDa.set(k, []); lancDa.get(k).push(l); }
  const porItem = new Map();
  for (const r of recebimentos) if (r.item_id != null) { const k = String(r.item_id); if (!porItem.has(k)) porItem.set(k, []); porItem.get(k).push(r); }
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
    const lancs = lancDa.get(String(n.id_sscrop)) || [];
    const pelaDespesa = lancs.flatMap((l) => porItem.get(String(l.item_id)) || []);
    const recs = [...new Map([...(porNumero.get(semZeros(n.numero)) || []), ...pelaDespesa].map((r) => [r.id, r])).values()];
    recs.forEach((r) => usados.add(r.id));
    const conjunto = recs.some((r) => numerosDoc(r.doc_recebimento).length > 1);
    const { recebido, escala } = ajustarEscala(recs.reduce((a, r) => a + (Number(r.quantidade) || 0), 0), qtd);
    const diferenca = recs.length ? recebido - qtd : null;
    const lancada = lancs.length > 0;
    const insumo = lancs.some((l) => l.tipo_sistema === 'I');
    let situacao;
    if (!recs.length) situacao = lancada && !insumo ? 'nao_insumo' : 'sem_recebimento';
    else if (conjunto) situacao = 'conjunto';
    else if (Math.abs(diferenca) <= TOLERANCIA) situacao = 'ok';
    else situacao = qtd && Math.abs(diferenca / qtd) > LIMITE_UNIDADE ? 'unidade' : 'diferenca';
    return {
      chave: n.chave, numero: n.numero, serie: n.serie, emissao: n.emissao, emitente: n.fornecedor, destinatario: n.destinatario,
      valor: Number(n.valor_total) || 0, produtos: [...new Set(its.map((i) => i.descricao).filter(Boolean))],
      cfop: cfops.join(', '), natureza: nat.grupo, compra: nat.financeiro !== false, quantidade: qtd, unidade: un,
      recebido: recs.length ? recebido : null, diferenca, situacao, escala,
      despesa: !lancada ? null : { insumo, tipos: [...new Set(lancs.map((l) => l.tipo_nome).filter(Boolean))] },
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
    unidade_conferir: compras.filter((l) => l.situacao === 'unidade').length, nao_insumo: compras.filter((l) => l.situacao === 'nao_insumo').length,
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
