'use strict';
/**
 * Tela Financeiro: as parcelas baixadas (pagas e recebidas) dos lançamentos da SSCrop, com a conciliação bancária, e a
 * validação da safra pelo período: a data da baixa de cada parcela comparada com o período da safra do lançamento.
 *
 * - "ok": lançamento da safra escolhida e baixa dentro do período dela;
 * - "antes" / "depois": lançamento da safra escolhida, baixa fora do período (antes do início / depois do fim);
 * - "outra safra": baixa dentro do período da safra escolhida, mas o lançamento está em outra safra (ou sem safra).
 *
 * Valor: o valor pago em R$ (price_paid da parcela). Despesa (D) = saída do caixa; receita (C) = entrada.
 */

const { agruparFornecedores } = require('./fornecedores');

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const arred = (v, c = 2) => Math.round(v * 10 ** c) / 10 ** c;
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

const VALIDACAO = {
  ok: 'Dentro do período da safra',
  antes: 'Baixa antes do início da safra',
  depois: 'Baixa depois do fim da safra',
  outra: 'Baixa no período, lançamento em outra safra',
  sem: 'Baixa no período, lançamento sem safra',
  reclassificada: 'Reclassificada para outra safra (no portal)',
  confirmada: 'Safra confirmada no portal (fora do período)',
};

/** Safra "principal": "Safra 25/26" (anos seguidos), não as auxiliares ("Safra 26/26", "2026/2026"). */
const principal = (s) => {
  const m = /^safra\s+(\d{2})\s*\/\s*(\d{2})$/i.exec(String(s.nome || '').trim());
  return Boolean(m) && (Number(m[2]) === (Number(m[1]) + 1) % 100);
};

/**
 * Safra sugerida para uma data de baixa: a principal cujo período contém a data; se nenhuma contém (intervalo entre
 * safras), a próxima principal, marcada como aproximada. { id, nome, aproximada } ou null.
 */
function safraDaData(data, safras = []) {
  const d = String(data || '');
  if (!/^\d{4}-\d{2}-\d{2}/.test(d)) return null;
  const ps = safras.filter((s) => principal(s) && s.data_inicial && s.data_final);
  const dentro = ps.filter((s) => d >= s.data_inicial && d <= s.data_final).sort((a, b) => String(b.data_inicial).localeCompare(String(a.data_inicial)))[0];
  if (dentro) return { id: dentro.id, nome: dentro.nome, aproximada: false };
  // entressafra (entre o fim de uma safra e o início da seguinte): fica na safra que acabou de terminar;
  // antes da primeira safra, a primeira; depois da última, nenhuma
  const anterior = ps.filter((s) => s.data_final < d).sort((a, b) => String(b.data_final).localeCompare(String(a.data_final)))[0];
  const proxima = ps.filter((s) => s.data_inicial > d).sort((a, b) => String(a.data_inicial).localeCompare(String(b.data_inicial)))[0];
  const s = anterior && proxima ? anterior : (!anterior ? proxima : null);
  return s ? { id: s.id, nome: s.nome, aproximada: true } : null;
}

/** Categoria > tipo de um tipo de despesa/receita da SSCrop (mesmo inativo: aqui é só o nome). */
function nomeTipo(tipos, id) {
  const t = tipos.get(Number(id));
  if (!t) return { categoria: null, tipo: null };
  const pai = t.categoria_id != null ? tipos.get(t.categoria_id) : null;
  return { categoria: pai ? String(pai.nome || '').trim() : String(t.nome || '').trim(), tipo: String(t.nome || '').trim() };
}

function lerItens(json) {
  try {
    const l = JSON.parse(json || '[]');
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}

/** Validação da parcela contra a safra escolhida ({ id, data_inicial, data_final }). */
function validar(p, safra) {
  const b = String(p.data_baixa || '');
  const dentro = b >= safra.data_inicial && b <= safra.data_final;
  if (Number(p.safra_id) === Number(safra.id)) return dentro ? 'ok' : b < safra.data_inicial ? 'antes' : 'depois';
  if (!dentro) return null; // nem da safra nem do período: fora do painel
  return p.safra_id ? 'outra' : 'sem';
}

/**
 * Uma linha da tela por parcela baixada. A safra que vale é a reclassificada no portal (quando há), senão a da SSCrop;
 * a parcela que saiu desta safra pela reclassificação continua à vista como "reclassificada".
 */
function linhaParcela(p, safra, tipos, safras = []) {
  const reclass = p.reclass_safra_id != null && p.reclass_safra_id !== '' ? Number(p.reclass_safra_id) : null;
  const efetiva = reclass != null ? { ...p, safra_id: reclass } : p;
  // a validação pela safra da SSCrop, sem o tratamento do portal (o filtro de validação também procura por ela:
  // "depois da safra" + situação "confirmadas" mostra as que eram depois e foram confirmadas)
  const original = validar(p, safra);
  let validacao = validar(efetiva, safra);
  // baixa na entressafra logo depois desta safra (antes de começar a seguinte): conta como desta safra
  if (validacao === 'depois') { const sd = safraDaData(p.data_baixa, safras); if (sd && sd.aproximada && Number(sd.id) === Number(safra.id)) validacao = 'ok'; }
  if (reclass != null && reclass !== Number(safra.id) && Number(p.safra_id) === Number(safra.id)) validacao = 'reclassificada';
  if (!validacao) return null;
  // safra confirmada no portal: a da SSCrop está certa, mesmo fora do período (sai das pendências)
  const confirmada = reclass == null && Boolean(p.conf_em);
  if (confirmada && validacao !== 'ok') validacao = 'confirmada';
  const valor = p.valor_pago != null && p.valor_pago !== '' ? num(p.valor_pago) : num(p.valor) * (num(p.cotacao) || 1);
  const itensBrutos = lerItens(p.itens);
  const totalItens = itensBrutos.reduce((s, i) => s + num(i.valor), 0);
  // os itens do lançamento, na proporção desta parcela (o rateio do valor pago)
  const itens = itensBrutos.map((i) => ({ ...nomeTipo(tipos, i.tipo_id), quantidade: num(i.quantidade),
    valor: arred(totalItens > 0 ? (num(i.valor) / totalItens) * valor : valor / itensBrutos.length) }));
  return {
    id: p.id, lancamento_id: p.lancamento_id, tipo: p.tipo_dc === 'C' ? 'entrada' : 'saida',
    documento: [p.doc_tipo, p.doc_numero].filter(Boolean).join(' nº ') || null, doc_tipo: p.doc_tipo || null, doc_numero: p.doc_numero || null,
    nota: p.nfe_id ? 'NF-e' : p.nfse_id ? 'NFS-e' : null,
    data_lancamento: p.data || null, vencimento: p.vencimento || null, data_baixa: p.data_baixa || null,
    conciliado: Number(p.conciliado) === 1, data_conciliacao: p.data_conciliacao || null,
    conta: p.conta || (p.conta_id ? `conta ${p.conta_id}` : null), conta_id: p.conta_id || null,
    pessoa: p.pessoa || null, pessoa_doc: p.pessoa_doc || null, fazenda: p.fazenda || null,
    safra: reclass != null ? (p.reclass_safra || `safra ${reclass}`) : p.safra || null, safra_id: reclass != null ? reclass : p.safra_id || null,
    safra_sscrop: p.safra || null, safra_sscrop_id: p.safra_id || null,
    reclassificacao: reclass != null ? { safra_id: reclass, safra: p.reclass_safra || null, motivo: p.reclass_motivo || null, em: p.reclass_em || null,
      por: p.reclass_por || null, ajustada_na_sscrop: Boolean(p.reclass_ajustado_em) } : null,
    validacao_original: original,
    confirmacao: confirmada ? { em: p.conf_em, por: p.conf_por || null, motivo: p.conf_motivo || null } : null,
    sugestao: ['ok', 'reclassificada', 'confirmada'].includes(validacao) ? null : safraDaData(p.data_baixa, safras),
    parcela: p.numero || null, forma_pagamento: p.forma_pagamento || null,
    valor: arred(valor), observacao: p.observacao || null, itens,
    descricao: itens.map((i) => i.tipo).filter(Boolean).filter((x, k, l) => l.indexOf(x) === k).join(', ') || null,
    categoria: itens.length ? itens.slice().sort((a, b) => b.valor - a.valor)[0].categoria : null,
    validacao,
  };
}

/**
 * Painel: { safra, totais, validacao, contas, meses, categorias, linhas } para a safra e os filtros:
 * conciliacao ('conciliadas' padrão | 'nao' | 'todas'), tipo ('saida' | 'entrada'), conta (id), validacao, busca, mes (AAAA-MM).
 */
function montarFinanceiro(parcelas, safra, { tipos = new Map(), conciliacao = 'conciliadas', tipo = '', conta = '', validacao = '', busca = '', mes = '',
  contas = [], validacoes = [], pessoas = [], documento = '', safras = [] } = {}) {
  // pessoas (fornecedores e clientes) agrupadas como em Compras: mesma raiz de CNPJ, mesmo CPF ou o mesmo nome
  const contagem = new Map();
  for (const p of parcelas) {
    const k = `${p.pessoa || ''}|${p.pessoa_doc || ''}`;
    if (p.pessoa) contagem.set(k, { fornecedor: p.pessoa, fornecedor_doc: p.pessoa_doc, notas: (contagem.get(k)?.notas || 0) + 1 });
  }
  const grupos = agruparFornecedores([...contagem.values()]);
  const todas = parcelas.map((p) => linhaParcela(p, safra, tipos, safras)).filter(Boolean)
    .map((l) => ({ ...l, pessoa_grupo: grupos.deNome.get(String(l.pessoa || '').trim()) || null }));
  const termo = normalizar(busca).trim();
  const listaContas = [...contas, ...(conta ? [String(conta)] : [])];
  const listaValid = [...validacoes, ...(validacao ? [validacao] : [])];
  // nº do documento: exato, sem os zeros à esquerda e sem pontuação ("000123" = "123"; "NF-123" = "NF123")
  const chaveDoc = (v) => normalizar(v).replace(/[^A-Z0-9]/g, '').replace(/^0+(?=\d)/, '');
  const doc = chaveDoc(documento);
  // os filtros menos o da conciliação (o cartão "baixadas sem conciliar" segue os demais filtros)
  const passa = (l) => {
    if (tipo && l.tipo !== tipo) return false;
    if (listaContas.length && !listaContas.includes(String(l.conta_id))) return false;
    if (listaValid.length && !listaValid.includes(l.validacao) && !listaValid.includes(l.validacao_original)) return false;
    if (pessoas.length && !pessoas.includes(l.pessoa_grupo)) return false;
    if (doc && chaveDoc(l.doc_numero) !== doc) return false;
    if (mes && !String(l.data_baixa || '').startsWith(mes)) return false;
    if (termo && !normalizar(`${l.documento || ''} ${l.pessoa || ''} ${l.observacao || ''} ${l.descricao || ''} ${l.conta || ''} ${l.categoria || ''}`).includes(termo)) return false;
    return true;
  };
  const linhas = todas.filter((l) => passa(l) && (conciliacao === 'todas' || (conciliacao === 'nao' ? !l.conciliado : l.conciliado)))
    .sort((a, b) => String(b.data_baixa).localeCompare(String(a.data_baixa)) || b.valor - a.valor);

  const soma = (l, t) => arred(l.filter((x) => !t || x.tipo === t).reduce((s, x) => s + x.valor, 0));
  const agrupar = (chave) => {
    const m = new Map();
    for (const l of linhas) {
      const k = chave(l);
      if (!m.has(k)) m.set(k, { chave: k, saidas: 0, entradas: 0, parcelas: 0 });
      const x = m.get(k);
      x[l.tipo === 'saida' ? 'saidas' : 'entradas'] += l.valor;
      x.parcelas += 1;
    }
    return [...m.values()].map((x) => ({ ...x, saidas: arred(x.saidas), entradas: arred(x.entradas), saldo: arred(x.entradas - x.saidas) }));
  };
  // categorias: rateio dos itens (saídas e entradas separadas)
  const cats = new Map();
  for (const l of linhas) {
    for (const i of l.itens.length ? l.itens : [{ categoria: null, valor: l.valor }]) {
      const k = `${l.tipo}|${i.categoria || '(sem categoria)'}`;
      if (!cats.has(k)) cats.set(k, { tipo: l.tipo, categoria: i.categoria || '(sem categoria)', valor: 0, parcelas: new Set() });
      const c = cats.get(k);
      c.valor += i.valor;
      c.parcelas.add(l.id);
    }
  }
  const resumoValid = Object.keys(VALIDACAO).map((k) => {
    const l = todas.filter((x) => x.validacao === k && (conciliacao === 'todas' || (conciliacao === 'nao' ? !x.conciliado : x.conciliado)));
    return { validacao: k, nome: VALIDACAO[k], parcelas: l.length, saidas: soma(l, 'saida'), entradas: soma(l, 'entrada') };
  });
  const naoConc = todas.filter((x) => !x.conciliado && passa(x));
  return {
    safra,
    totais: {
      parcelas: linhas.length, lancamentos: new Set(linhas.map((l) => l.lancamento_id)).size,
      saidas: soma(linhas, 'saida'), entradas: soma(linhas, 'entrada'), saldo: arred(soma(linhas, 'entrada') - soma(linhas, 'saida')),
      nao_conciliadas: { parcelas: naoConc.length, valor: arred(naoConc.reduce((s, x) => s + x.valor, 0)) },
      fora_do_periodo: linhas.filter((l) => !['ok', 'reclassificada', 'confirmada'].includes(l.validacao)).length,
      // tratadas no portal: na safra toda (não dependem dos filtros de validação, conta, pessoa...)
      reclassificadas: todas.filter((l) => l.reclassificacao).length,
      confirmadas: todas.filter((l) => l.validacao === 'confirmada').length,
    },
    validacao: resumoValid,
    contas: agrupar((l) => l.conta || '(sem conta)').sort((a, b) => (b.saidas + b.entradas) - (a.saidas + a.entradas)),
    meses: agrupar((l) => String(l.data_baixa || '').slice(0, 7)).sort((a, b) => a.chave.localeCompare(b.chave)),
    categorias: [...cats.values()].map((c) => ({ ...c, valor: arred(c.valor), parcelas: c.parcelas.size })).sort((a, b) => b.valor - a.valor),
    pessoas: grupos.grupos,
    linhas,
  };
}

module.exports = { montarFinanceiro, linhaParcela, validar, safraDaData, nomeTipo, VALIDACAO };
