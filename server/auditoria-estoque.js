'use strict';
/**
 * Auditoria › Estoque por produto: escolhe a safra e o insumo e cruza o volume comprado com as saídas e o estoque.
 *
 * Fontes:
 * - compras e recebimentos (entradas no estoque): do banco do portal (sincronizados da SSCrop);
 * - aplicações (baixas), outras movimentações (entradas e saídas avulsas: bonificação, sinistro, ajuste) e
 *   transferências entre pontos: da SSCrop na hora (relatórios filtrados pelo insumo);
 * - estoque: o relatório de estoque de insumos da SSCrop (estoque inicial do cadastro e os totais dela).
 *
 * O id do estoque no relatório de estoque é o mesmo agro_input_id das aplicações: é por ele que se filtram as baixas.
 * Transferência só muda o ponto de estoque: entra no histórico, não no saldo total.
 */

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const arred = (v, c = 4) => Math.round(num(v) * 10 ** c) / 10 ** c;
/** "62026-06-26" (erro de digitação na SSCrop) → "2026-06-26"; o resto, os 10 primeiros caracteres. */
const dataLimpa = (v) => {
  const m = String(v || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const ano = String(v).match(/^(\d+)-/);
  return ano && ano[1].length > 4 ? `${ano[1].slice(-4)}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`;
};
const txt = (v) => (v == null ? '' : String(v).trim());

/** Busca na SSCrop o estoque, as aplicações, as outras movimentações e as transferências do insumo (só leitura). */
async function buscarNaSscrop(api, tipoId) {
  const est = await api.get('/reports/stock_agro_inputs', { filters: { n_debt_credit_type_id: tipoId }, page: 1 });
  const estoque = (Array.isArray(est) ? est : []).find((x) => Number(x.debt_credit_type_id) === Number(tipoId)) || null;
  if (!estoque) return { estoque: null, aplicacoes: [], outras: [], transferencias: [] };
  const aplicacoes = [];
  const vistos = new Set();
  for await (const pagina of api.paginar('/reports/agro_input_applications', { params: { filters: { n_agro_input_id: estoque.id } }, chave: (r) => `${r.id}-${r.agro_plot_id}` })) {
    for (const r of pagina) {
      const k = `${r.id}-${r.agro_plot_id}`;
      if (Number(r.agro_input_id) === Number(estoque.id) && !vistos.has(k)) { vistos.add(k); aplicacoes.push(r); }
    }
  }
  const outras = [];
  for await (const pagina of api.paginar('/reports/other_moves', { params: { filters: { n_debt_credit_type_id: tipoId } } })) {
    outras.push(...pagina.filter((r) => Number(r.debt_credit_type_id) === Number(tipoId)));
  }
  // transferências: a lista não filtra por item; os itens de cada uma trazem o tipo de despesa
  const transferencias = [];
  for await (const pagina of api.paginar('/transfers')) {
    for (const t of pagina) {
      for (const i of t.transfer_items || []) if (Number(i.debt_credit_type_id) === Number(tipoId)) transferencias.push({ ...t, quantidade: i.quantity, item_id: i.id });
    }
  }
  return { estoque, aplicacoes, outras, transferencias };
}

/**
 * Monta o cruzamento. d: { produto, estoque, aplicacoes, outras, transferencias, compras, recebimentos, pontos };
 * safra: { id, nome, de, ate } ou null (todo o histórico); hoje: 'AAAA-MM-DD'.
 */
function montarCruzamento(d, { safra = null, hoje = new Date().toISOString().slice(0, 10) } = {}) {
  const est = d.estoque || {};
  const pontos = new Map((d.pontos || []).map((p) => [String(p.id), txt(p.nome)]));
  const inicial = num(est.initial_stock);

  // --- movimentos (sinal: + entra no estoque, − sai; transferência 0)
  const movs = [];
  for (const r of d.recebimentos || []) {
    movs.push({ tipo: 'recebimento', data: dataLimpa(r.data), quantidade: num(r.quantidade), sinal: 1, documento: [txt(r.doc_tipo), txt(r.doc_numero)].filter(Boolean).join(' '),
      quem: txt(r.fornecedor), ponto: txt(r.ponto_estoque), detalhe: r.safra ? `compra da ${r.safra}` : '', id: `r${r.id}` });
  }
  const programadas = [];
  for (const a of d.aplicacoes || []) {
    const m = { tipo: 'aplicacao', data: dataLimpa(a.initial_date), quantidade: num(a.quantity), sinal: -1, documento: a.doc_number ? `OS ${txt(a.doc_number)}` : '',
      quem: [txt(a.farm_name), txt(a.agro_plot_name)].filter(Boolean).join(' · '), ponto: txt(a.stock_point_name), detalhe: [txt(a.crop_name), txt(a.service_type_name)].filter(Boolean).join(' · '),
      safra_id: a.crop_id == null ? null : String(a.crop_id), safra_nome: txt(a.crop_name), area: num(a.area_applied), id: `a${a.id}-${a.agro_plot_id}` };
    if (a.done === false) programadas.push(m); else movs.push(m);
  }
  for (const o of d.outras || []) {
    const entra = o.move_type === 'input';
    movs.push({ tipo: entra ? 'outra_entrada' : 'outra_saida', data: dataLimpa(o.other_move_date), quantidade: num(o.quantity), sinal: entra ? 1 : -1,
      documento: o.doc_number ? `Doc ${txt(o.doc_number)}` : '', quem: txt(o.person_name), ponto: txt(o.stock_point_name), detalhe: txt(o.notes), id: `o${o.id}` });
  }
  for (const t of d.transferencias || []) {
    movs.push({ tipo: 'transferencia', data: dataLimpa(t.transfer_date), quantidade: num(t.quantidade), sinal: 0, documento: t.doc_number ? `Doc ${txt(t.doc_number)}` : '',
      quem: `${pontos.get(String(t.origin_id)) || t.origin_id} → ${pontos.get(String(t.destiny_id)) || t.destiny_id}`, ponto: '', detalhe: txt(t.notes), id: `t${t.id}-${t.item_id}` });
  }
  const ordem = { outra_entrada: 0, recebimento: 1, transferencia: 2, aplicacao: 3, outra_saida: 4 };
  movs.sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) || ordem[a.tipo] - ordem[b.tipo]);
  const soma = (l, tipo) => l.filter((m) => m.tipo === tipo).reduce((s, m) => s + m.quantidade, 0);

  // --- conferência geral (todo o histórico): os totais da SSCrop × a soma dos movimentos que o portal achou
  const compradoTotal = (d.compras || []).reduce((s, c) => s + num(c.quantidade), 0);
  const tot = { recebido: soma(movs, 'recebimento'), aplicado: soma(movs, 'aplicacao'), outras_entradas: soma(movs, 'outra_entrada'), outras_saidas: soma(movs, 'outra_saida') };
  const calculado = inicial + tot.recebido + tot.outras_entradas - tot.aplicado - tot.outras_saidas;
  const linha = (chave, nome, sscrop, portal) => ({ chave, nome, sscrop: arred(sscrop), portal: arred(portal), diferenca: arred(portal - sscrop) });
  const conferencia = d.estoque ? [
    linha('comprado', 'Comprado', num(est.purchases), compradoTotal),
    linha('recebido', 'Recebido (entrada no estoque)', num(est.receipts), tot.recebido),
    linha('aplicado', 'Aplicado (baixas)', num(est.applieds), tot.aplicado),
    linha('outras_entradas', 'Outras entradas', num(est.other_inputs), tot.outras_entradas),
    linha('outras_saidas', 'Outras saídas', num(est.other_outputs), tot.outras_saidas),
    linha('estoque', 'Estoque (inicial + entradas − saídas)', num(est.stock), calculado),
  ] : [];
  const tolerancia = (v) => Math.abs(v) > Math.max(0.01, Math.abs(num(est.stock)) * 1e-6);

  // --- a safra: estoque no início, o que entrou e saiu no período, o estoque no fim (e hoje)
  const de = safra?.de || null;
  const ate = safra?.ate || null;
  const antes = movs.filter((m) => de && m.data && m.data < de);
  const noPeriodo = movs.filter((m) => (!de || (m.data && m.data >= de)) && (!ate || (m.data && m.data <= ate)));
  const depois = movs.filter((m) => ate && m.data && m.data > ate);
  const semData = movs.filter((m) => !m.data);
  const saldoDe = (l) => l.reduce((s, m) => s + m.sinal * m.quantidade, 0);
  const inicio = inicial + saldoDe(antes);
  const per = { recebido: soma(noPeriodo, 'recebimento'), outras_entradas: soma(noPeriodo, 'outra_entrada'), aplicado: soma(noPeriodo, 'aplicacao'), outras_saidas: soma(noPeriodo, 'outra_saida') };
  // o aplicado do período por safra do cultivo (ex.: na 25/26 entram também as aplicações da segunda safra 26/26)
  const porSafra = new Map();
  for (const m of noPeriodo.filter((x) => x.tipo === 'aplicacao')) porSafra.set(m.safra_nome || '–', (porSafra.get(m.safra_nome || '–') || 0) + m.quantidade);
  const fim = inicio + per.recebido + per.outras_entradas - per.aplicado - per.outras_saidas;
  const hojeCalc = fim + saldoDe(depois) + saldoDe(semData);

  // --- compras da safra (lançamento da compra na safra) × o aplicado na safra (cultivos da safra)
  const comprasSafra = (d.compras || []).filter((c) => !safra || String(c.safra_id) === String(safra.id));
  const compradoSafra = comprasSafra.reduce((s, c) => s + num(c.quantidade), 0);
  const recebidoSafra = comprasSafra.reduce((s, c) => s + num(c.recebido), 0);
  const aplicadoSafra = movs.filter((m) => m.tipo === 'aplicacao' && (!safra || m.safra_id === String(safra.id))).reduce((s, m) => s + m.quantidade, 0);

  // --- histórico do período com o saldo acumulado (começa no estoque do início)
  let saldo = inicio;
  const historico = noPeriodo.map((m) => { saldo += m.sinal * m.quantidade; return { ...m, quantidade: arred(m.quantidade), saldo: arred(saldo) }; });

  return {
    produto: d.produto, unidade: txt(est.short_name) || d.produto?.unidade || '',
    safra: safra ? { id: safra.id, nome: safra.nome, de, ate, em_andamento: !ate || ate >= hoje } : null,
    tem_estoque: Boolean(d.estoque),
    conferencia, conferencia_ok: conferencia.every((x) => !tolerancia(x.diferenca)),
    estoque_sscrop: arred(num(est.stock)), estoque_inicial_cadastro: arred(inicial),
    periodo: {
      inicio: arred(inicio), recebido: arred(per.recebido), outras_entradas: arred(per.outras_entradas), aplicado: arred(per.aplicado), outras_saidas: arred(per.outras_saidas),
      aplicado_por_safra: [...porSafra.entries()].map(([safra, q]) => ({ safra, quantidade: arred(q) })).sort((a, b) => b.quantidade - a.quantidade),
      fim: arred(fim), hoje_calculado: arred(hojeCalc), diferenca_hoje: arred(hojeCalc - num(est.stock)), sem_data: semData.length,
    },
    compras_safra: {
      comprado: arred(compradoSafra), recebido: arred(recebidoSafra), a_receber: arred(Math.max(0, compradoSafra - recebidoSafra)), aplicado: arred(aplicadoSafra),
      sobra: arred(compradoSafra - aplicadoSafra),
      lista: comprasSafra.map((c) => ({ id: c.id, data: c.data, fornecedor: c.fornecedor, documento: [txt(c.doc_tipo), txt(c.doc_numero)].filter(Boolean).join(' '),
        safra: c.safra, fazenda: c.fazenda, quantidade: arred(c.quantidade), recebido: arred(c.recebido), valor: arred(c.valor, 2) })),
    },
    programadas: { n: programadas.length, quantidade: arred(programadas.reduce((s, m) => s + m.quantidade, 0)) },
    historico,
  };
}

module.exports = { buscarNaSscrop, montarCruzamento, dataLimpa };
