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
 *
 * Combustível (tipo de sistema F, categoria Combustíveis): a compra entra direto no estoque (não há recebimento) e a baixa é
 * o abastecimento (relatório de abastecimentos, pelo id do combustível do relatório de estoque de combustíveis). O diesel
 * tem milhares de abastecimentos (minutos para buscar tudo), então a busca começa no início da safra: o estoque do início
 * sai de trás para frente, do estoque de hoje da SSCrop menos o que entrou e saiu desde então, e a conferência fica com as
 * compras (o total do portal × o da SSCrop).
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

/** Combustível? (tipo de sistema F) */
const eCombustivel = (produto) => String(produto?.tipo_sistema || '').toUpperCase() === 'F';

/**
 * Busca na SSCrop o estoque, as baixas (aplicações ou abastecimentos), as outras movimentações e as transferências do
 * produto (só leitura). desde: 'AAAA-MM-DD' para começar numa data (combustível); sem ele, todo o histórico.
 */
async function buscarNaSscrop(api, produto, { desde = null } = {}) {
  const tipoId = Number(produto.id);
  const comb = eCombustivel(produto);
  const est = await api.get(comb ? '/reports/stock_fuels' : '/reports/stock_agro_inputs', { filters: { n_debt_credit_type_id: tipoId }, page: 1 });
  const estoque = (Array.isArray(est) ? est : []).find((x) => Number(x.debt_credit_type_id) === tipoId) || null;
  if (!estoque) return { estoque: null, aplicacoes: [], abastecimentos: [], outras: [], transferencias: [], desde };
  const aplicacoes = [];
  const abastecimentos = [];
  const vistos = new Set();
  if (comb) {
    const filters = { n_fuel_id: estoque.id, ...(desde ? { g_fuelling_date: desde } : {}) };
    for await (const pagina of api.paginar('/reports/fuellings', { params: { filters } })) {
      for (const r of pagina) if (Number(r.fuel_id) === Number(estoque.id) && !vistos.has(r.id)) { vistos.add(r.id); abastecimentos.push(r); }
    }
  } else {
    for await (const pagina of api.paginar('/reports/agro_input_applications', { params: { filters: { n_agro_input_id: estoque.id } }, chave: (r) => `${r.id}-${r.agro_plot_id}` })) {
      for (const r of pagina) {
        const k = `${r.id}-${r.agro_plot_id}`;
        if (Number(r.agro_input_id) === Number(estoque.id) && !vistos.has(k)) { vistos.add(k); aplicacoes.push(r); }
      }
    }
  }
  const outras = [];
  const filtrosOutras = { n_debt_credit_type_id: tipoId, ...(desde ? { g_other_move_date: desde } : {}) };
  for await (const pagina of api.paginar('/reports/other_moves', { params: { filters: filtrosOutras } })) {
    outras.push(...pagina.filter((r) => Number(r.debt_credit_type_id) === tipoId));
  }
  // transferências: a lista não filtra por item; os itens de cada uma trazem o tipo de despesa
  const transferencias = [];
  for await (const pagina of api.paginar('/transfers')) {
    for (const t of pagina) {
      for (const i of t.transfer_items || []) if (Number(i.debt_credit_type_id) === tipoId) transferencias.push({ ...t, quantidade: i.quantity, item_id: i.id });
    }
  }
  return { estoque, aplicacoes, abastecimentos, outras, transferencias, desde };
}

/**
 * Combustível: o que entrou e saiu de cada tanque antes de `desde` (para o saldo do tanque no início da busca). A compra
 * de combustível não tem ponto e entra no ponto padrão (como na SSCrop); para os outros tanques, soma os abastecimentos e
 * as outras movimentações de antes, filtrados pelo ponto (as transferências entram na montagem, que já tem todas). O
 * saldo do ponto padrão sai do estoque total menos os outros. Demora (milhares de abastecimentos): a rota guarda o resultado.
 * Devolve { padrao_id, padrao_nome, pontos: [{ id, nome, padrao }], movimento: { ponto_id: entradas − saídas }, calculado_em }.
 */
async function buscarTanquesAntes(api, produto, desde) {
  const tipoId = Number(produto.id);
  const est = await api.get('/reports/stock_fuels', { filters: { n_debt_credit_type_id: tipoId }, page: 1 });
  const estoque = (Array.isArray(est) ? est : []).find((x) => Number(x.debt_credit_type_id) === tipoId);
  const pontosF = [];
  for await (const pagina of api.paginar('/stock_points')) pontosF.push(...pagina.filter((p) => String(p.used_in || '').toUpperCase() === 'F'));
  const padrao = pontosF.find((p) => p.default === true);
  if (!estoque || !padrao) return null;
  const ate = new Date(new Date(`${desde}T12:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
  const antesDe = (v) => { const dt = dataLimpa(v); return !dt || dt < desde; };
  const movimento = {};
  for (const p of pontosF.filter((x) => x.id !== padrao.id)) {
    let q = 0;
    const vistos = new Set();
    for await (const pagina of api.paginar('/reports/fuellings', { params: { filters: { n_fuel_id: estoque.id, n_stock_point_id: p.id, l_fuelling_date: ate } } })) {
      for (const r of pagina) {
        if (Number(r.fuel_id) !== Number(estoque.id) || Number(r.stock_point_id) !== Number(p.id) || !antesDe(r.fuelling_date) || vistos.has(r.id)) continue;
        vistos.add(r.id); q -= num(r.quantity);
      }
    }
    for await (const pagina of api.paginar('/reports/other_moves', { params: { filters: { n_debt_credit_type_id: tipoId, n_stock_point_id: p.id, l_other_move_date: ate } } })) {
      for (const r of pagina) {
        if (Number(r.debt_credit_type_id) !== tipoId || Number(r.stock_point_id) !== Number(p.id) || !antesDe(r.other_move_date)) continue;
        q += String(r.move_type || '').toLowerCase().startsWith('in') ? num(r.quantity) : -num(r.quantity);
      }
    }
    movimento[String(p.id)] = arred(q);
  }
  return { padrao_id: String(padrao.id), padrao_nome: txt(padrao.stock_point_name), pontos: pontosF.map((p) => ({ id: String(p.id), nome: txt(p.stock_point_name), padrao: p.id === padrao.id })),
    movimento, calculado_em: new Date().toISOString() };
}

/**
 * Combustível: o que o produto tinha movimentado antes de "desde", tirado de uma consulta só (buscarNaSscrop): o total do
 * relatório de estoque menos o que veio no período. Guardado junto com o histórico dos tanques, serve para saber, sem buscar
 * o passado de novo, se alguém lançou, alterou ou excluiu algo de antes da safra (aí o histórico dos tanques é refeito).
 */
function marcaDoPassado(d) {
  const est = d?.estoque;
  if (!est || !d.desde) return null;
  const doPeriodo = (v) => { const dt = dataLimpa(v); return Boolean(dt) && dt >= d.desde; };
  let ab = 0, oe = 0, os = 0;
  for (const r of d.abastecimentos || []) if (doPeriodo(r.fuelling_date)) ab += num(r.quantity);
  for (const r of d.outras || []) {
    if (!doPeriodo(r.other_move_date)) continue;
    if (String(r.move_type || '').toLowerCase().startsWith('in')) oe += num(r.quantity); else os += num(r.quantity);
  }
  return { abastecido: arred(num(est.fuellings) - ab), outras_entradas: arred(num(est.other_inputs) - oe), outras_saidas: arred(num(est.other_outputs) - os) };
}

/** O que mudou antes da safra entre a marca guardada e a de agora ({ abastecido, outras_entradas, outras_saidas }: agora − guardado), ou null. */
function mudancaNoPassado(guardada, agora) {
  if (!guardada || !agora) return null;
  const dif = {};
  for (const k of ['abastecido', 'outras_entradas', 'outras_saidas']) { const x = arred(num(agora[k]) - num(guardada[k])); if (Math.abs(x) > 0.001) dif[k] = x; }
  return Object.keys(dif).length ? dif : null;
}

/**
 * Monta o cruzamento. d: { produto, estoque, aplicacoes, abastecimentos, outras, transferencias, compras, recebimentos, pontos,
 * desde }; desde (só combustível): os movimentos da SSCrop começam nessa data.
 * safra: { id, nome, de, ate } ou null (todo o histórico); hoje: 'AAAA-MM-DD'.
 * fazenda (id): o estoque da SSCrop é um só (não separa por ponto de estoque); o portal vincula cada ponto a uma fazenda
 * (d.pontoFazenda: { ponto_id: fazenda_id }, Auditoria › Pontos de estoque × fazenda) e monta o estoque da fazenda pelos
 * movimentos nos pontos dela: recebimento, aplicação, abastecimento e outra movimentação pelo ponto; a compra de combustível
 * (sem ponto) pela fazenda do lançamento; transferência entre fazendas vira saída de uma e entrada da outra. O estoque inicial
 * do cadastro não tem ponto e fica fora da fazenda; com a busca a partir de uma data (combustível) o estoque do início da
 * fazenda não é conhecido e o balanço mostra só o movimento do período. A conferência com a SSCrop continua do produto inteiro.
 */
function montarCruzamento(d, { safra = null, fazenda = null, hoje = new Date().toISOString().slice(0, 10) } = {}) {
  const comb = eCombustivel(d.produto);
  const e0 = d.estoque || {};
  // o estoque de combustíveis não traz o saldo nem o recebido: a compra entra direto e o saldo é a conta
  const est = comb ? { ...e0, receipts: e0.purchases, applieds: e0.fuellings, short_name: e0.unit_name,
    stock: num(e0.initial_stock) + num(e0.purchases) + num(e0.other_inputs) - num(e0.fuellings) - num(e0.other_outputs) } : e0;
  const desde = comb && d.desde ? d.desde : null;
  const pontos = new Map((d.pontos || []).map((p) => [String(p.id), txt(p.nome)]));
  const inicial = num(est.initial_stock);

  // --- movimentos (sinal: + entra no estoque, − sai; transferência 0)
  let movs = [];
  // combustível: a compra é a entrada no estoque, na data do lançamento
  // (sem ponto na compra: entra no ponto padrão de combustível, como na SSCrop; sem saber o padrão, vai pela fazenda do lançamento)
  const padraoId = comb && d.antes?.padrao_id ? String(d.antes.padrao_id) : null;
  if (comb) {
    for (const c of d.compras || []) {
      movs.push({ tipo: 'recebimento', data: dataLimpa(c.data), quantidade: num(c.quantidade), sinal: 1, documento: [txt(c.doc_tipo), txt(c.doc_numero)].filter(Boolean).join(' '),
        quem: txt(c.fornecedor), ponto: padraoId ? d.antes.padrao_nome : txt(c.fazenda), detalhe: [c.safra ? `compra da ${c.safra}` : '', padraoId && c.fazenda ? `lançada para ${txt(c.fazenda)}` : ''].filter(Boolean).join(' · '),
        ...(padraoId ? { ponto_id: padraoId } : {}), fazenda_lanc: c.fazenda_id == null ? null : String(c.fazenda_id), id: `c${c.id}` });
    }
  }
  for (const r of comb ? [] : d.recebimentos || []) {
    movs.push({ tipo: 'recebimento', data: dataLimpa(r.data), quantidade: num(r.quantidade), sinal: 1, documento: [txt(r.doc_tipo), txt(r.doc_numero)].filter(Boolean).join(' '),
      quem: txt(r.fornecedor), ponto: txt(r.ponto_estoque), detalhe: r.safra ? `compra da ${r.safra}` : '', ponto_id: r.ponto_estoque_id, id: `r${r.id}` });
  }
  const programadas = [];
  for (const a of d.aplicacoes || []) {
    const m = { tipo: 'aplicacao', data: dataLimpa(a.initial_date), quantidade: num(a.quantity), sinal: -1, documento: a.doc_number ? `OS ${txt(a.doc_number)}` : '',
      quem: [txt(a.farm_name), txt(a.agro_plot_name)].filter(Boolean).join(' · '), ponto: txt(a.stock_point_name), detalhe: [txt(a.crop_name), txt(a.service_type_name)].filter(Boolean).join(' · '),
      safra_id: a.crop_id == null ? null : String(a.crop_id), safra_nome: txt(a.crop_name), area: num(a.area_applied), ponto_id: a.stock_point_id, id: `a${a.id}-${a.agro_plot_id}` };
    if (a.done === false) programadas.push(m); else movs.push(m);
  }
  for (const f of d.abastecimentos || []) {
    movs.push({ tipo: 'aplicacao', data: dataLimpa(f.fuelling_date), quantidade: num(f.quantity), sinal: -1,
      documento: num(f.horimetre) ? `Horímetro ${num(f.horimetre).toLocaleString('pt-BR')}` : '', quem: txt(f.machine_name).replace(/\s*-\s*$/, ''),
      ponto: txt(f.stock_point_name), detalhe: [txt(f.service_type_name), txt(f.farm_name), txt(f.person_name), txt(f.notes)].filter(Boolean).join(' · '), ponto_id: f.stock_point_id,
      lanc: { tipo: 'abastecimento', id: f.id, data: dataLimpa(f.fuelling_date) }, responsavel: txt(f.person_name) || null, id: `f${f.id}` });
  }
  for (const o of d.outras || []) {
    const entra = o.move_type === 'input';
    movs.push({ tipo: entra ? 'outra_entrada' : 'outra_saida', data: dataLimpa(o.other_move_date), quantidade: num(o.quantity), sinal: entra ? 1 : -1,
      documento: o.doc_number ? `Doc ${txt(o.doc_number)}` : '', quem: txt(o.person_name), ponto: txt(o.stock_point_name), detalhe: txt(o.notes), ponto_id: o.stock_point_id,
      lanc: o.other_move_id ? { tipo: 'outra', id: o.other_move_id, data: String(o.other_move_date || '').slice(0, 10) } : null, responsavel: txt(o.person_name) || null, id: `o${o.id}` });
  }
  for (const t of d.transferencias || []) {
    movs.push({ tipo: 'transferencia', data: dataLimpa(t.transfer_date), quantidade: num(t.quantidade), sinal: 0, documento: t.doc_number ? `Doc ${txt(t.doc_number)}` : '',
      quem: `${pontos.get(String(t.origin_id)) || t.origin_id} → ${pontos.get(String(t.destiny_id)) || t.destiny_id}`, ponto: '', detalhe: txt(t.notes), origem_id: t.origin_id, destino_id: t.destiny_id,
      lanc: { tipo: 'transferencia', id: t.id, data: String(t.transfer_date || '').slice(0, 10) }, id: `t${t.id}-${t.item_id}` });
  }
  // busca a partir de uma data: os movimentos do portal (compras) também começam nela
  if (desde) movs = movs.filter((m) => m.data && m.data >= desde);
  const ordem = { outra_entrada: 0, recebimento: 1, transferencia: 2, aplicacao: 3, outra_saida: 4 };
  movs.sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) || ordem[a.tipo] - ordem[b.tipo]);
  const soma = (l, tipo) => l.filter((m) => m.tipo === tipo).reduce((s, m) => s + m.quantidade, 0);

  // --- conferência geral (todo o histórico): os totais da SSCrop × a soma dos movimentos que o portal achou
  const compradoTotal = (d.compras || []).reduce((s, c) => s + num(c.quantidade), 0);
  const tot = { recebido: soma(movs, 'recebimento'), aplicado: soma(movs, 'aplicacao'), outras_entradas: soma(movs, 'outra_entrada'), outras_saidas: soma(movs, 'outra_saida') };
  const calculado = inicial + tot.recebido + tot.outras_entradas - tot.aplicado - tot.outras_saidas;
  const linha = (chave, nome, sscrop, portal) => ({ chave, nome, sscrop: arred(sscrop), portal: arred(portal), diferenca: arred(portal - sscrop) });
  const conferencia = !d.estoque ? [] : desde ? [linha('comprado', 'Comprado', num(est.purchases), compradoTotal)] : [
    linha('comprado', 'Comprado', num(est.purchases), compradoTotal),
    linha('recebido', 'Recebido (entrada no estoque)', num(est.receipts), tot.recebido),
    linha('aplicado', 'Aplicado (baixas)', num(est.applieds), tot.aplicado),
    linha('outras_entradas', 'Outras entradas', num(est.other_inputs), tot.outras_entradas),
    linha('outras_saidas', 'Outras saídas', num(est.other_outputs), tot.outras_saidas),
    linha('estoque', 'Estoque (inicial + entradas − saídas)', num(est.stock), calculado),
  ];
  const tolerancia = (v) => Math.abs(v) > Math.max(0.01, Math.abs(num(est.stock)) * 1e-6);

  // --- a fazenda de cada movimento, pelo ponto de estoque (vínculo do portal)
  const pf = new Map(Object.entries(d.pontoFazenda || {}).map(([pt, f]) => [String(pt), String(f)]));
  const nomeFaz = new Map((d.fazendas || []).map((f) => [String(f.id), txt(f.nome)]));
  const fazDoPonto = (pt) => (pt == null ? null : pf.get(String(pt)) || null);
  for (const m of [...movs, ...programadas]) {
    if (m.tipo === 'transferencia') { m.faz_origem = fazDoPonto(m.origem_id); m.faz_destino = fazDoPonto(m.destino_id); }
    else m.fazenda_id = m.ponto_id != null ? fazDoPonto(m.ponto_id) : m.fazenda_lanc || null;
  }
  const fz = fazenda ? String(fazenda) : null;
  // os movimentos da fazenda; transferência entre fazendas: saída da origem, entrada no destino; dentro da fazenda: 0
  const base = !fz ? movs : movs.flatMap((m) => {
    if (m.tipo !== 'transferencia') return m.fazenda_id === fz ? [m] : [];
    const sai = m.faz_origem === fz;
    const entra = m.faz_destino === fz;
    return sai || entra ? [{ ...m, sinal: sai && entra ? 0 : entra ? 1 : -1 }] : [];
  });

  // --- a safra: estoque no início, o que entrou e saiu no período, o estoque no fim (e hoje)
  const de = safra?.de || null;
  const ate = safra?.ate || null;
  const antes = base.filter((m) => de && m.data && m.data < de);
  const noPeriodo = base.filter((m) => (!de || (m.data && m.data >= de)) && (!ate || (m.data && m.data <= ate)));
  const depois = base.filter((m) => ate && m.data && m.data > ate);
  const semData = base.filter((m) => !m.data);
  const saldoDe = (l) => l.reduce((s, m) => s + m.sinal * m.quantidade, 0);
  const transf = (l, sinal) => l.filter((m) => m.tipo === 'transferencia' && m.sinal === sinal).reduce((s, m) => s + m.quantidade, 0);
  // a partir de uma data, o início sai de trás para frente: o estoque de hoje menos o que entrou e saiu desde então;
  // na fazenda: o estoque inicial do cadastro não tem ponto, e com a busca a partir de uma data o início não é conhecido
  // combustível a partir de uma data, com o histórico dos tanques (d.antes): o saldo de cada tanque no início da busca
  // (os outros tanques pelo que entrou e saiu antes; o padrão é o estoque total menos os outros) e hoje
  let tanques = null;
  if (comb && desde && d.antes?.pontos?.length) {
    const ini = new Map(d.antes.pontos.map((p) => [String(p.id), 0]));
    const soma0 = (pt, q) => { if (pt == null) return; const k = String(pt); ini.set(k, (ini.get(k) || 0) + q); };
    for (const [pt, q] of Object.entries(d.antes.movimento || {})) soma0(pt, num(q));
    for (const t of d.transferencias || []) {
      const dt = dataLimpa(t.transfer_date);
      if (dt && dt >= desde) continue;
      soma0(t.origin_id, -num(t.quantidade)); soma0(t.destiny_id, num(t.quantidade));
    }
    const inicioTotal = num(est.stock) - saldoDe(movs);
    const outros = [...ini.entries()].filter(([k]) => k !== String(d.antes.padrao_id)).reduce((x, [, v]) => x + v, 0);
    ini.set(String(d.antes.padrao_id), inicioTotal - outros);
    const agora = new Map(ini);
    for (const m of movs) {
      if (m.tipo === 'transferencia') { agora.set(String(m.origem_id), (agora.get(String(m.origem_id)) || 0) - m.quantidade); agora.set(String(m.destino_id), (agora.get(String(m.destino_id)) || 0) + m.quantidade); }
      else if (m.ponto_id != null) agora.set(String(m.ponto_id), (agora.get(String(m.ponto_id)) || 0) + m.sinal * m.quantidade);
    }
    tanques = [...ini.keys()].map((id) => ({ id, nome: d.antes.pontos.find((p) => String(p.id) === id)?.nome || pontos.get(id) || id, padrao: id === String(d.antes.padrao_id),
      fazenda_id: fazDoPonto(id), fazenda: nomeFaz.get(fazDoPonto(id)) || null, inicio: arred(ini.get(id)), hoje: arred(agora.get(id)) }))
      .filter((t) => !fz || t.fazenda_id === fz)
      .sort((a, b) => Number(b.padrao) - Number(a.padrao) || a.nome.localeCompare(b.nome, 'pt-BR'));
  }
  const inicioTanques = tanques && fz ? tanques.reduce((x, t) => x + t.inicio, 0) : null;
  const inicioDesconhecido = Boolean(fz && desde && inicioTanques == null);
  const inicio = fz ? (desde ? (inicioTanques ?? 0) + saldoDe(antes) : saldoDe(antes)) : desde ? num(est.stock) - saldoDe(movs) : inicial + saldoDe(antes);
  const per = { recebido: soma(noPeriodo, 'recebimento'), outras_entradas: soma(noPeriodo, 'outra_entrada'), aplicado: soma(noPeriodo, 'aplicacao'), outras_saidas: soma(noPeriodo, 'outra_saida'),
    transf_entrada: transf(noPeriodo, 1), transf_saida: transf(noPeriodo, -1) };
  // o aplicado do período por safra do cultivo (ex.: na 25/26 entram também as aplicações da segunda safra 26/26)
  const porSafra = new Map();
  for (const m of noPeriodo.filter((x) => x.tipo === 'aplicacao' && !comb)) porSafra.set(m.safra_nome || '–', (porSafra.get(m.safra_nome || '–') || 0) + m.quantidade);
  const fim = inicio + saldoDe(noPeriodo);
  const hojeCalc = fim + saldoDe(depois) + saldoDe(semData);

  // --- pontos de estoque com movimento no período e sem fazenda vinculada (ficam fora de qualquer fazenda)
  const semVinculo = new Map();
  const de0 = (m) => (!de || (m.data && m.data >= de)) && (!ate || (m.data && m.data <= ate));
  for (const m of movs.filter(de0)) {
    const lista = m.tipo === 'transferencia' ? [[m.origem_id, m.faz_origem], [m.destino_id, m.faz_destino]] : m.ponto_id != null ? [[m.ponto_id, m.fazenda_id]] : [];
    for (const [pt, f] of lista) {
      if (pt == null || f) continue;
      const x = semVinculo.get(String(pt)) || { id: String(pt), nome: pontos.get(String(pt)) || m.ponto || String(pt), movimentos: 0 };
      x.movimentos += 1;
      semVinculo.set(String(pt), x);
    }
  }

  // --- compras da safra × o aplicado (na fazenda, a fazenda do lançamento). Insumo: a compra lançada na safra (compra
  // antecipada para a safra conta nela). Combustível: o abastecimento não tem safra, então a compra também vai pela data,
  // no período da safra; as lançadas na safra fora do período e as do período lançadas em outra safra ficam avisadas.
  const daFazenda = (d.compras || []).filter((c) => !fz || String(c.fazenda_id) === fz);
  const naData = (c) => { const dt = dataLimpa(c.data); return Boolean(dt) && (!de || dt >= de) && (!ate || dt <= ate); };
  const naSafra = (c) => !safra || String(c.safra_id) === String(safra.id);
  const porData = comb && safra && de;
  const comprasSafra = daFazenda.filter((c) => (porData ? naData(c) : naSafra(c)));
  const resumo = (l) => ({ n: l.length, quantidade: arred(l.reduce((s, c) => s + num(c.quantidade), 0)),
    safras: [...new Set(l.map((c) => c.safra || 'sem safra'))] });
  const foraDoPeriodo = porData ? resumo(daFazenda.filter((c) => naSafra(c) && !naData(c))) : null;
  const outraSafra = porData ? resumo(comprasSafra.filter((c) => !naSafra(c))) : null;
  const compradoSafra = comprasSafra.reduce((s, c) => s + num(c.quantidade), 0);
  const recebidoSafra = comb ? compradoSafra : comprasSafra.reduce((s, c) => s + num(c.recebido), 0);
  // combustível: o abastecimento não tem safra; vale o abastecido no período da safra
  const aplicadoSafra = (comb ? noPeriodo : base.filter((m) => !safra || m.safra_id === String(safra.id))).filter((m) => m.tipo === 'aplicacao').reduce((s, m) => s + m.quantidade, 0);
  const progs = programadas.filter((m) => !fz || m.fazenda_id === fz);

  // --- histórico do período com o saldo acumulado (começa no estoque do início)
  let saldo = inicio;
  const historico = noPeriodo.map((m) => { saldo += m.sinal * m.quantidade; return { ...m, quantidade: arred(m.quantidade), saldo: arred(saldo) }; });

  const fazendasVinculadas = [...new Set(pf.values())].map((id) => ({ id, nome: nomeFaz.get(id) || id })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return {
    produto: d.produto, unidade: txt(est.short_name) || d.produto?.unidade || '', combustivel: comb, desde,
    fazenda: fz ? { id: fz, nome: nomeFaz.get(fz) || fz, inicio_desconhecido: inicioDesconhecido, inicial_fora: !desde && inicial !== 0 } : null,
    fazendas: fazendasVinculadas,
    pontos_sem_fazenda: [...semVinculo.values()].sort((a, b) => b.movimentos - a.movimentos),
    safra: safra ? { id: safra.id, nome: safra.nome, de, ate, em_andamento: !ate || ate >= hoje } : null,
    tem_estoque: Boolean(d.estoque),
    conferencia, conferencia_ok: conferencia.every((x) => !tolerancia(x.diferenca)),
    estoque_sscrop: arred(num(est.stock)), estoque_inicial_cadastro: arred(inicial),
    periodo: {
      inicio: arred(inicio), recebido: arred(per.recebido), outras_entradas: arred(per.outras_entradas), aplicado: arred(per.aplicado), outras_saidas: arred(per.outras_saidas),
      transf_entrada: arred(per.transf_entrada), transf_saida: arred(per.transf_saida),
      aplicado_por_safra: [...porSafra.entries()].map(([safra, q]) => ({ safra, quantidade: arred(q) })).sort((a, b) => b.quantidade - a.quantidade),
      fim: arred(fim), hoje_calculado: arred(hojeCalc), diferenca_hoje: fz ? null : arred(hojeCalc - num(est.stock)), sem_data: semData.length,
    },
    compras_safra: {
      comprado: arred(compradoSafra), recebido: arred(recebidoSafra), a_receber: arred(Math.max(0, compradoSafra - recebidoSafra)), aplicado: arred(aplicadoSafra),
      sobra: arred(compradoSafra - aplicadoSafra), criterio: porData ? 'periodo' : 'safra', fora_do_periodo: foraDoPeriodo, outra_safra: outraSafra,
      lista: comprasSafra.map((c) => ({ id: c.id, data: c.data, fornecedor: c.fornecedor, documento: [txt(c.doc_tipo), txt(c.doc_numero)].filter(Boolean).join(' '),
        safra: c.safra, fazenda: c.fazenda, quantidade: arred(c.quantidade), recebido: arred(comb ? c.quantidade : c.recebido), valor: arred(c.valor, 2) })),
    },
    programadas: { n: progs.length, quantidade: arred(progs.reduce((s, m) => s + m.quantidade, 0)) },
    tanques, compra_no_ponto: padraoId ? d.antes.padrao_nome : null, tanques_calculado_em: d.antes?.calculado_em || null,
    historico,
  };
}

/**
 * Quando e por quem o lançamento foi feito na SSCrop. A API não diz o usuário que lançou: traz a data e a hora em que foi
 * criado e alterado (created_at/updated_at) e a pessoa responsável informada no lançamento (person_id, pode vir vazia).
 * Busca os lançamentos do dia (o endpoint filtra pela data) e acha pelo id. tipo: outra | abastecimento | transferencia.
 */
const LANCAMENTOS = {
  outra: { caminho: '/other_moves', campo: 'other_move_date' },
  abastecimento: { caminho: '/fuellings', campo: 'fuelling_date' },
  transferencia: { caminho: '/transfers', campo: 'transfer_date' },
};
async function buscarLancamento(api, { tipo, id, data }) {
  const def = LANCAMENTOS[tipo];
  if (!def) return null;
  const filters = { [`g_${def.campo}`]: data, [`l_${def.campo}`]: data };
  for await (const pagina of api.paginar(def.caminho, { params: { filters } })) {
    const x = pagina.find((r) => String(r.id) === String(id));
    if (x) return { criado_em: x.created_at || null, alterado_em: x.updated_at || null, pessoa_id: x.person_id ?? null, notas: txt(x.notes) };
  }
  return null;
}

module.exports = { buscarLancamento, buscarNaSscrop, buscarTanquesAntes, marcaDoPassado, mudancaNoPassado, montarCruzamento, dataLimpa, eCombustivel };
