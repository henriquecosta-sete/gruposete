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

/**
 * Como o recebimento foi lançado na SSCrop: pelo nº do pedido (documento = nº do lançamento da compra), por nota fiscal
 * (tipo de documento NF, ou só números), por outro documento (romaneio, empréstimo...) ou sem documento.
 */
function formaRecebimento(r) {
  const doc = String(r.doc_recebimento || '').trim();
  if (!doc) return 'sem_documento';
  const nums = numerosDoc(doc);
  // o documento é o nº do lançamento da compra: pedido; se a compra foi lançada pela NF, é a nota
  if (r.doc_compra && nums.length && numerosDoc(r.doc_compra).some((n) => nums.includes(n))) return /nota|nf/i.test(String(r.doc_compra_tipo || '')) ? 'nota' : 'pedido';
  if (/nota|nf/i.test(String(r.doc_recebimento_tipo || '')) || /^[\d\s./-]+$/.test(doc)) return 'nota';
  return 'outro';
}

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
const PALAVRAS_GENERICAS = new Set(['SEMENTE', 'SEMENTES', 'FERTILIZANTE', 'FERTILIZANTES', 'MINERAL', 'SIMPLES', 'GRAOS', 'ADUBO', 'PRODUTO', 'INSUMO', 'STANDARD', 'GRANSETE']);
/** Palavras do nome do insumo na SSCrop que identificam o produto na descrição da nota ("Spartan" → "GRANSETE SPARTAN IBC"). */
const palavras = (t) => norm(t).split(/[^A-Z0-9]+/).filter((p) => p.length >= 4 && !PALAVRAS_GENERICAS.has(p));
/** O insumo aparece na descrição da nota? (as palavras do nome do fornecedor, ex. "NORTOX", não contam) */
const mesmoProduto = (insumo, produtos, emitente = '') => {
  const doFornecedor = new Set(palavras(emitente));
  const alvo = ` ${norm(produtos.join(' ')).replace(/[^A-Z0-9]+/g, ' ')} `;
  return palavras(insumo).filter((p) => !doFornecedor.has(p)).some((p) => alvo.includes(` ${p} `));
};
const diasEntre = (a, b) => (new Date(`${b}T12:00:00`) - new Date(`${a}T12:00:00`)) / 864e5;
const recebimentoLinha = (r, como) => ({ id: r.id, data: r.data, quantidade: Number(r.quantidade) || 0, quantidade_origem: r.quantidade_origem == null ? null : Number(r.quantidade_origem),
  insumo: r.insumo, ponto_estoque: r.ponto_estoque, fazenda: r.fazenda, safra: r.safra, documento: r.doc_recebimento, pedido: r.doc_compra || null, item_id: r.item_id ?? null, como });

/**
 * Recebimento lançado pelo pedido (sem o nº da NF no documento): liga às notas ainda sem recebimento do fornecedor.
 * 1) pela quantidade: um recebimento com a mesma quantidade da nota (até 0,5%), lançado de 15 dias antes a 120 dias
 *    depois da emissão; com o mesmo produto, ou quantidade exata;
 * 2) pelo pedido: o que sobra recebido em cada pedido (item de compra) vai para as notas do mesmo produto, na ordem
 *    da emissão, enquanto houver saldo (a última pode ficar parcial).
 * A nota fica "pelo_pedido" (sai do alerta, para conferir) com o pedido e o recebimento à vista.
 */
function rastrearPeloPedido(linhas, livres, usados) {
  const pendentes = () => linhas.filter((l) => l.compra && l.situacao === 'sem_recebimento');
  const marcar = (l, recs, recebido, como) => {
    l.situacao = 'pelo_pedido'; l.rastreio = como; l.recebido = recebido; l.diferenca = recebido - l.quantidade;
    l.recebimentos = recs.map((r) => recebimentoLinha(r, como));
  };
  // 1) quantidade
  for (const l of pendentes()) {
    if (!l.quantidade) continue;
    const cand = livres.filter((r) => !usados.has(r.id) && l.emissao && r.data && diasEntre(l.emissao, r.data) >= -15 && diasEntre(l.emissao, r.data) <= 120)
      .map((r) => ({ r, q: ajustarEscala(Number(r.quantidade) || 0, l.quantidade).recebido }))
      .filter(({ r, q }) => { const d = Math.abs(q - l.quantidade); return d <= TOLERANCIA || (d <= l.quantidade * 0.005 && mesmoProduto(r.insumo, l.produtos, l.emitente)); })
      .sort((a, b) => Math.abs(diasEntre(l.emissao, a.r.data)) - Math.abs(diasEntre(l.emissao, b.r.data)));
    if (!cand.length) continue;
    usados.add(cand[0].r.id);
    marcar(l, [cand[0].r], cand[0].q, 'quantidade');
  }
  // 2) saldo de cada item do pedido (um insumo); data fora do razoável (digitada errada) não serve de referência
  const hoje = new Date().toLocaleDateString('sv-SE');
  const porItem = new Map();
  for (const r of livres) if (!usados.has(r.id) && r.item_id != null) { const k = String(r.item_id); if (!porItem.has(k)) porItem.set(k, []); porItem.get(k).push(r); }
  for (const recs of porItem.values()) {
    let saldo = recs.reduce((a, r) => a + (Number(r.quantidade) || 0), 0);
    const datas = recs.map((r) => r.data).filter((d) => d && d >= '2000-01-01' && d <= hoje).sort();
    if (!datas.length) continue;
    const [primeira, ultima] = [datas[0], datas.at(-1)];
    // a nota vem antes (ou até 15 dias depois) do último recebimento e no máximo 1 ano antes do primeiro
    const abertas = linhas.filter((l) => l.compra && (l.situacao === 'sem_recebimento' || l.rastreio === 'pedido_parcial'));
    const notas = abertas.filter((l) => l.quantidade && l.emissao && mesmoProduto(recs[0].insumo, l.produtos, l.emitente)
      && diasEntre(ultima, l.emissao) <= 15 && diasEntre(l.emissao, primeira) <= 365)
      .sort((a, b) => (b.rastreio === 'pedido_parcial') - (a.rastreio === 'pedido_parcial') || String(a.emissao).localeCompare(String(b.emissao)));
    let usou = false;
    for (const l of notas) {
      if (saldo <= TOLERANCIA) break;
      const ja = l.rastreio === 'pedido_parcial' ? l.recebido : 0;
      const falta = l.quantidade - ja;
      const vai = Math.min(saldo, falta);
      const anteriores = ja ? l.recebimentos : [];
      marcar(l, [], ja + vai, 'pedido');
      l.recebimentos = [...anteriores, ...recs.map((r) => recebimentoLinha(r, 'pedido'))];
      if (vai < falta - TOLERANCIA) l.rastreio = 'pedido_parcial';
      saldo -= vai;
      usou = true;
    }
    if (usou) recs.forEach((r) => usados.add(r.id));
  }
}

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
      chave: n.chave, numero: n.numero, serie: n.serie, chave_acesso: n.chave_acesso || null, emissao: n.emissao, emitente: n.fornecedor, destinatario: n.destinatario,
      itens: its.map((i) => ({ descricao: i.descricao, cfop: i.cfop, unidade: i.unidade, quantidade: Number(i.quantidade) || 0, valor: i.valor_total == null ? null : Number(i.valor_total) })),
      valor: Number(n.valor_total) || 0, produtos: [...new Set(its.map((i) => i.descricao).filter(Boolean))],
      cfop: cfops.join(', '), natureza: nat.grupo, compra: nat.financeiro !== false && nat.grupo !== 'Devolução', quantidade: qtd, unidade: un,
      recebido: recs.length ? recebido : null, diferenca, situacao, escala,
      despesa: !lancada ? null : { insumo, tipos: [...new Set(lancs.map((l) => l.tipo_nome).filter(Boolean))] },
      recebimentos: recs.map((r) => recebimentoLinha(r, 'nf')),
    };
  });
  rastrearPeloPedido(linhas, recebimentos.filter((r) => !usados.has(r.id)), usados);
  const semNota = recebimentos.filter((r) => !usados.has(r.id)).map((r) => ({
    id: r.id, data: r.data, insumo: r.insumo, fornecedor: r.fornecedor, quantidade: Number(r.quantidade) || 0, documento: r.doc_recebimento,
    documento_tipo: r.doc_recebimento_tipo, ponto_estoque: r.ponto_estoque, fazenda: r.fazenda, safra: r.safra,
    pedido: r.doc_compra || null, item_id: r.item_id ?? null, lancamento_id: r.lancamento_id ?? null,
    quantidade_origem: r.quantidade_origem == null ? null : Number(r.quantidade_origem), placa: r.placa || null,
    frete: r.frete == null ? null : Number(r.frete), valor_nf: r.valor_nf == null ? null : Number(r.valor_nf),
    pedido_data: r.data_compra || null, pedido_tipo: r.doc_compra_tipo || null, pedido_obs: r.obs_compra || null,
    item_comprado: r.item_comprado == null ? null : Number(r.item_comprado), item_valor: r.item_valor == null ? null : Number(r.item_valor),
    forma: formaRecebimento(r),
  }));

  const soma = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
  const compras = linhas.filter((l) => l.compra);
  const pend = compras.filter((l) => l.situacao === 'sem_recebimento');
  const dif = compras.filter((l) => l.situacao === 'diferenca');
  const pedido = compras.filter((l) => l.situacao === 'pelo_pedido');
  const totais = {
    pelo_pedido: pedido.length,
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

/**
 * A nota parece de insumo? Alguma palavra da descrição dos itens (4+ letras, sem as do nome do fornecedor) aparece no
 * nome de um insumo cadastrado na SSCrop. Só sugestão (jarra, ponta de pulverização, grampo de cerca não batem; um
 * insumo que nunca foi cadastrado também não): quem decide é a classificação manual.
 */
function catalogoInsumos(nomes) {
  const cat = new Set();
  for (const n of nomes) for (const p of norm(n).split(/[^A-Z0-9]+/)) if (p.length >= 4 && !/^\d+$/.test(p) && p !== 'GRANSETE') cat.add(p);
  return cat;
}
function pareceInsumo(produtos, emitente, catalogo) {
  const doFornecedor = new Set(norm(emitente).split(/[^A-Z0-9]+/));
  return norm(produtos.join(' ')).split(/[^A-Z0-9]+/).some((p) => p.length >= 4 && !/^\d+$/.test(p) && !doFornecedor.has(p) && catalogo.has(p));
}

/** Fornecedor pela raiz do CNPJ (8 dígitos: matriz e filiais); CPF inteiro. */
const raizDoc = (d) => { const x = so(d); return x.length === 14 ? x.slice(0, 8) : x; };

module.exports = { raizDoc, cruzarInsumos, resumoCompras, numerosDoc, quantidadeEstoque, norm, so, catalogoInsumos, pareceInsumo };
