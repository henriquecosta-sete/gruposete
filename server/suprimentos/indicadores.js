'use strict';
/**
 * Painel de compras (Suprimentos › Painel de compras): gestão à vista e avaliação das compras.
 *
 * Indicadores escolhidos a partir do que os sistemas de compras de mercado acompanham (compra fora do canal, ou
 * "maverick spend"; compra com concorrência / spend under management; economia negociada; ciclo da requisição ao
 * pedido e à entrega, por etapa; entrega no prazo; qualidade no recebimento; compras urgentes; concentração em
 * fornecedores), com o que o fluxo do portal registra:
 *   - pedido direto = compra feita fora dos compradores, sem cotação;
 *   - pedido do fluxo = solicitação aprovada → cotação → mapa → pedido.
 *
 * `carregarDados(q)` lê o banco (só leitura); `montarIndicadores(dados, opcoes)` é puro (testável).
 * Período: pelos pedidos aprovados no intervalo (data de aprovação) e pelas solicitações enviadas no intervalo.
 * Valores em R$ (valor_brl quando o pedido é em outra moeda).
 */

const DIA = 86400000;
const APROVADOS = ['aprovado', 'faturado'];
/** Referência de mercado para compra fora do canal (pedidos fora do fluxo) — guias de indicadores citam até 5%. */
const REFERENCIA_FORA = 5;
/**
 * Regra de concorrência (Usuários › Regra de concorrência; sup_config): mínimo de propostas na cotação e o valor do pedido
 * a partir do qual ela vale. Abaixo do valor o pedido fica dispensado (ex.: não cotar 3 vezes uma compra de R$ 100).
 */
const REGRA_CONCORRENCIA = { minimo: 3, a_partir_de: 0 };
function regraConcorrencia(x = {}) {
  const m = Math.round(Number(x.minimo));
  const v = Number(x.a_partir_de);
  return { minimo: m >= 1 && m <= 10 ? m : REGRA_CONCORRENCIA.minimo, a_partir_de: v >= 0 && Number.isFinite(v) ? v : REGRA_CONCORRENCIA.a_partir_de };
}

const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const arred = (v, c = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** c) / 10 ** c);
const tempo = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
const dias = (a, b) => { const x = tempo(a); const y = tempo(b); return x != null && y != null && y >= x ? (y - x) / DIA : null; };
const mediana = (l) => {
  const v = l.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const media = (l) => { const v = l.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const pct = (a, b) => (b > 0 ? arred((a / b) * 100, 1) : null);
const valorDe = (p) => num(p.valor_brl != null ? p.valor_brl : p.valor_total);

/** Lê o que o painel precisa (só SELECT). q: (sql, params) => linhas, com placeholders `?`. */
async function carregarDados(q) {
  const [pedidos, solicitacoes, solItens, cotFornecedores, precos, recebimentos, conferencias, fazendas, pedItens] = await Promise.all([
    q(`SELECT p.id, p.numero, p.solicitacao_id, p.cotacao_id, p.fornecedor_id, p.fornecedor, p.documento, p.moeda, p.valor_total, p.valor_brl,
        p.prazo_entrega_dias, p.status, p.criado_em, p.aprovado_em, p.nota_chave, p.direto, p.observacao, p.motivo,
        COALESCE(p.fazenda_id, s.fazenda_id) AS fazenda_id, COALESCE(p.tipo, s.tipo) AS tipo, s.prioridade,
        COALESCE(p.imobilizado_descricao, s.imobilizado_descricao) AS maquina, COALESCE(p.imobilizado_codigo, s.imobilizado_codigo) AS maquina_codigo,
        c.nome AS lancado_por, r.nome AS responsavel, n.numero AS nota_numero, n.emissao AS nota_emissao
      FROM sup_pedidos p LEFT JOIN sup_solicitacoes s ON s.id = p.solicitacao_id LEFT JOIN sup_usuarios c ON c.id = p.criado_por
      LEFT JOIN sup_responsaveis_compra r ON r.id = p.responsavel_id LEFT JOIN sscrop_notas_compra n ON n.chave = p.nota_chave`),
    q(`SELECT id, numero, tipo, prioridade, status, fazenda_id, criado_em, enviado_em, aprovado_em FROM sup_solicitacoes WHERE status <> 'rascunho'`),
    q('SELECT solicitacao_id, ordem, quantidade, descricao, unidade FROM sup_solicitacao_itens'),
    q('SELECT id, cotacao_id, nome, respondeu, moeda FROM sup_cotacao_fornecedores'),
    q('SELECT cotacao_id, fornecedor_id, ordem, preco_unitario, quantidade, escolhido, situacao FROM sup_cotacao_precos'),
    q('SELECT pedido_id, recebido_em, no_destino FROM sup_recebimentos'),
    // itens conferidos: na entrada do CD e na chegada do romaneio à fazenda
    q(`SELECT r.pedido_id, ri.divergencia FROM sup_recebimento_itens ri JOIN sup_recebimentos r ON r.id = ri.recebimento_id
       UNION ALL SELECT ei.pedido_id, ei.divergencia FROM sup_envio_itens ei WHERE ei.quantidade_recebida IS NOT NULL`),
    q('SELECT id, nome FROM sscrop_fazendas'),
    // itens dos pedidos com a categoria do item no cadastro da SSCrop (sem item_id: item sem cadastro)
    q(`SELECT i.pedido_id, i.item_id, i.descricao, i.unidade, i.quantidade, i.preco_unitario, c.nome AS categoria
       FROM sup_pedido_itens i LEFT JOIN sscrop_tipos_despesa t ON t.id = i.item_id LEFT JOIN sscrop_tipos_despesa c ON c.id = t.categoria_id`),
  ]);
  return { pedidos, solicitacoes, solItens, cotFornecedores, precos, recebimentos, conferencias, fazendas, pedItens };
}

/** Período pelo atalho: mes (este mês), 30, 90, ano, tudo; ou de/ate (AAAA-MM-DD). Datas inclusivas, no fuso do Brasil (−3h). */
function periodo({ atalho = '90', de = null, ate = null } = {}, hoje = new Date()) {
  const local = new Date(hoje.getTime() - 3 * 3600000).toISOString().slice(0, 10);
  if (de || ate) return { de: de || null, ate: ate || local, atalho: 'datas' };
  if (atalho === 'tudo') return { de: null, ate: local, atalho };
  if (atalho === 'mes') return { de: `${local.slice(0, 7)}-01`, ate: local, atalho };
  if (atalho === 'ano') return { de: `${local.slice(0, 4)}-01-01`, ate: local, atalho };
  const n = Number(atalho) > 0 ? Number(atalho) : 90;
  return { de: new Date(Date.parse(`${local}T12:00:00Z`) - (n - 1) * DIA).toISOString().slice(0, 10), ate: local, atalho: String(n) };
}
/** A data (ISO completo) cai no período? Compara pela data local (−3h). */
const noPeriodo = (iso, p) => {
  const t = tempo(iso);
  if (t == null) return false;
  const d = new Date(t - 3 * 3600000).toISOString().slice(0, 10);
  return (!p.de || d >= p.de) && (!p.ate || d <= p.ate);
};
const mesDe = (iso) => { const t = tempo(iso); return t == null ? null : new Date(t - 3 * 3600000).toISOString().slice(0, 7); };

/** Agrupa e soma: chave(x) → { nome, n, valor }, ordenado pelo valor. */
function agrupar(lista, chave, nome = chave) {
  const m = new Map();
  for (const x of lista) {
    const k = chave(x);
    if (k == null || k === '') continue;
    const g = m.get(k) || { chave: k, nome: nome(x), n: 0, valor: 0, tipos: {} };
    g.n += 1; g.valor += valorDe(x);
    // por tipo da compra: estoque, aplicação direta ou serviço
    const tp = ['estoque', 'aplicacao', 'servico'].includes(x.tipo) ? x.tipo : 'estoque';
    const t = g.tipos[tp] || (g.tipos[tp] = { n: 0, valor: 0 });
    t.n += 1; t.valor += valorDe(x);
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.valor - a.valor || b.n - a.n);
}

/**
 * Economia negociada do pedido do fluxo: em cada item escolhido no mapa, (média das propostas válidas − preço escolhido)
 * × quantidade. Só entram itens com 2 ou mais propostas na mesma moeda. Também conta os itens comprados acima do menor
 * preço (escolha por prazo, marca etc.).
 */
function economiaDoPedido(p, ctx) {
  const precos = ctx.precosPorCotacao.get(p.cotacao_id) || [];
  const forn = ctx.fornecedores;
  const moedaEscolhida = (forn.get(p.fornecedor_id) || {}).moeda || 'R$';
  const r = { economia: 0, base: 0, itens: 0, acima_menor: 0, acima: [] };
  for (const esc of precos.filter((x) => Number(x.escolhido) === 1 && x.fornecedor_id === p.fornecedor_id)) {
    const pc = num(esc.preco_unitario);
    if (!(pc > 0)) continue;
    const propostas = precos.filter((x) => x.ordem === esc.ordem && num(x.preco_unitario) > 0 && x.situacao !== 'nao_tem'
      && Number((forn.get(x.fornecedor_id) || {}).respondeu) === 1 && ((forn.get(x.fornecedor_id) || {}).moeda || 'R$') === moedaEscolhida);
    const validos = propostas.map((x) => num(x.preco_unitario));
    if (validos.length < 2) continue;
    const qtd = num(esc.quantidade) || num(ctx.qtdItem.get(`${p.solicitacao_id}|${esc.ordem}`)) || 1;
    const med = validos.reduce((s, x) => s + x, 0) / validos.length;
    // pedido em outra moeda: converte pela razão do próprio pedido (valor_brl / valor_total)
    const fator = moedaEscolhida === 'R$' || !num(p.valor_total) ? 1 : num(p.valor_brl) / num(p.valor_total) || 1;
    r.economia += (med - pc) * qtd * fator;
    r.base += med * qtd * fator;
    r.itens += 1;
    const menor = Math.min(...validos);
    if (pc > menor + 1e-9) {
      r.acima_menor += 1;
      const deMenor = propostas.filter((x) => Math.abs(num(x.preco_unitario) - menor) < 1e-9).map((x) => (forn.get(x.fornecedor_id) || {}).nome).filter(Boolean);
      const item = ctx.itemSol.get(`${p.solicitacao_id}|${esc.ordem}`) || {};
      r.acima.push({ pedido_id: p.id, numero: p.numero, item: item.descricao || `Item ${esc.ordem}`, unidade: item.unidade || null, quantidade: arred(qtd, 4),
        fornecedor: p.fornecedor, preco: arred(pc * fator, 4), menor_preco: arred(menor * fator, 4), menor_fornecedor: deMenor.join(', ') || null,
        diferenca: arred((pc - menor) * qtd * fator), moeda: moedaEscolhida });
    }
  }
  return r;
}

/**
 * Valor por categoria do item (cadastro da SSCrop): soma quantidade × preço dos itens dos pedidos; n = pedidos com itens
 * da categoria. Pedido em outra moeda: converte pela razão do próprio pedido. Item sem item_id: "Item sem cadastro".
 */
function categoriasDosItens(aprovados, itens) {
  const porPedido = new Map(aprovados.map((p) => [p.id, p]));
  const m = new Map();
  let total = 0;
  for (const i of itens) {
    const p = porPedido.get(i.pedido_id);
    if (!p) continue;
    const fator = p.valor_brl != null && num(p.valor_total) ? num(p.valor_brl) / num(p.valor_total) : 1;
    const v = num(i.quantidade) * num(i.preco_unitario) * fator;
    const nome = i.categoria || (i.item_id ? 'Sem categoria' : 'Item sem cadastro');
    const g = m.get(nome) || { chave: nome, nome, valor: 0, itens: 0, pedidos: new Set(), fornecedores: new Map() };
    g.valor += v; g.itens += 1; g.pedidos.add(p.id);
    // dentro da categoria: quanto foi de cada fornecedor
    const fk = String(p.documento || p.fornecedor || '').trim() || '–';
    const f = g.fornecedores.get(fk) || { chave: fk, nome: p.fornecedor || p.documento || '–', valor: 0, pedidos: new Set(), itens: new Map() };
    f.valor += v; f.pedidos.add(p.id);
    g.fornecedores.set(fk, f);
    // e, dentro do fornecedor, cada item comprado (mesmo item em vários pedidos soma)
    const ik = i.item_id ? `id:${i.item_id}` : `d:${String(i.descricao || '').trim().toUpperCase()}|${i.unidade || ''}`;
    const it = f.itens.get(ik) || { chave: ik, nome: i.descricao || '–', unidade: i.unidade || null, quantidade: 0, valor: 0, pedidos: new Set() };
    it.quantidade += num(i.quantidade); it.valor += v; it.pedidos.add(p.numero);
    f.itens.set(ik, it);
    m.set(nome, g);
    total += v;
  }
  return [...m.values()].map((g) => ({ chave: g.chave, nome: g.nome, valor: arred(g.valor), itens: g.itens, n: g.pedidos.size, pct: pct(g.valor, total),
    fornecedores: [...g.fornecedores.values()].map((f) => ({ chave: f.chave, nome: f.nome, valor: arred(f.valor), n: f.pedidos.size, pct: pct(f.valor, g.valor),
      itens: [...f.itens.values()].map((it) => ({ chave: it.chave, nome: it.nome, unidade: it.unidade, quantidade: arred(it.quantidade, 4), valor: arred(it.valor),
        preco_medio: it.quantidade ? arred(it.valor / it.quantidade, 4) : null, pedidos: [...it.pedidos].sort((a, b) => num(a) - num(b)) }))
        .sort((a, b) => b.valor - a.valor) }))
      .sort((a, b) => b.valor - a.valor) }))
    .sort((a, b) => b.valor - a.valor);
}

/**
 * Monta o painel. opcoes: { periodo: { de, ate }, fazendaId, hoje: Date }.
 */
function montarIndicadores(d, { periodo: per = periodo(), fazendaId = null, hoje = new Date(), regra: regraDada } = {}) {
  const regra = regraConcorrencia(regraDada);
  const daFazenda = (x) => !fazendaId || String(x.fazenda_id) === String(fazendaId);
  const todos = (d.pedidos || []).filter(daFazenda).map((p) => ({ ...p, direto: Number(p.direto) === 1, valor: valorDe(p) }));
  const solicitacoes = (d.solicitacoes || []).filter(daFazenda);
  const solPorId = new Map(solicitacoes.map((s) => [s.id, s]));
  const nomeFazenda = new Map((d.fazendas || []).map((f) => [String(f.id), f.nome]));

  // primeira entrada de cada pedido (no CD ou direto na fazenda)
  const chegada = new Map();
  for (const r of d.recebimentos || []) {
    const atual = chegada.get(r.pedido_id);
    if (!atual || String(r.recebido_em) < atual) chegada.set(r.pedido_id, r.recebido_em);
  }

  const ctx = {
    fornecedores: new Map((d.cotFornecedores || []).map((f) => [f.id, f])),
    precosPorCotacao: new Map(),
    qtdItem: new Map((d.solItens || []).map((i) => [`${i.solicitacao_id}|${i.ordem}`, i.quantidade])),
    itemSol: new Map((d.solItens || []).map((i) => [`${i.solicitacao_id}|${i.ordem}`, i])),
    respostas: new Map(),
  };
  for (const x of d.precos || []) { if (!ctx.precosPorCotacao.has(x.cotacao_id)) ctx.precosPorCotacao.set(x.cotacao_id, []); ctx.precosPorCotacao.get(x.cotacao_id).push(x); }
  for (const f of d.cotFornecedores || []) if (Number(f.respondeu) === 1) ctx.respostas.set(f.cotacao_id, (ctx.respostas.get(f.cotacao_id) || 0) + 1);

  // pedidos do período: aprovados (data de aprovação no período)
  const aprovados = todos.filter((p) => APROVADOS.includes(p.status) && noPeriodo(p.aprovado_em, per));
  const fluxo = aprovados.filter((p) => !p.direto);
  const diretos = aprovados.filter((p) => p.direto);
  const valorTotal = aprovados.reduce((s, p) => s + p.valor, 0);
  const valorDireto = diretos.reduce((s, p) => s + p.valor, 0);

  // --- compra com concorrência (propostas respondidas na cotação do pedido)
  const faixas = { uma: { n: 0, valor: 0 }, duas: { n: 0, valor: 0 }, tres: { n: 0, valor: 0 } };
  const propostas = [];
  for (const p of fluxo) {
    const n = ctx.respostas.get(p.cotacao_id) || 0;
    propostas.push(n);
    const f = n >= 3 ? faixas.tres : n === 2 ? faixas.duas : faixas.uma;
    f.n += 1; f.valor += p.valor;
  }
  // pela regra: pedido do fluxo a partir do valor precisa do mínimo de propostas; abaixo dele, dispensado
  const sujeitos = fluxo.filter((p) => p.valor >= regra.a_partir_de - 1e-9);
  const conformes = sujeitos.filter((p) => (ctx.respostas.get(p.cotacao_id) || 0) >= regra.minimo);
  const foraDaRegra = sujeitos.filter((p) => (ctx.respostas.get(p.cotacao_id) || 0) < regra.minimo);
  const soma = (l) => l.reduce((s0, p) => s0 + p.valor, 0);

  // --- economia negociada
  let economia = 0; let baseEconomia = 0; let itensEconomia = 0; let acimaMenor = 0;
  const itensAcima = [];
  const economiaPorPedido = new Map();
  for (const p of fluxo) {
    const e = economiaDoPedido(p, ctx);
    economiaPorPedido.set(p.id, e.economia);
    economia += e.economia; baseEconomia += e.base; itensEconomia += e.itens; acimaMenor += e.acima_menor;
    itensAcima.push(...e.acima);
  }

  // --- ciclo por etapa (dias)
  const solPeriodo = solicitacoes.filter((s) => noPeriodo(s.enviado_em || s.criado_em, per));
  const primeiroPedidoDaSol = new Map();
  for (const p of todos.filter((x) => !x.direto && x.solicitacao_id)) {
    const atual = primeiroPedidoDaSol.get(p.solicitacao_id);
    if (!atual || String(p.criado_em) < String(atual.criado_em)) primeiroPedidoDaSol.set(p.solicitacao_id, p);
  }
  const tAprovSol = solPeriodo.map((s) => dias(s.enviado_em, s.aprovado_em));
  const tCotacao = fluxo.map((p) => { const s = solPorId.get(p.solicitacao_id); return s ? dias(s.aprovado_em, p.criado_em) : null; });
  const tAprovPed = fluxo.map((p) => dias(p.criado_em, p.aprovado_em));
  const tEntrega = aprovados.filter((p) => p.tipo !== 'servico').map((p) => dias(p.aprovado_em, chegada.get(p.id)));
  const tPedido = fluxo.map((p) => { const s = solPorId.get(p.solicitacao_id); return s ? dias(s.enviado_em, p.aprovado_em) : null; });
  const etapa = (chave, nome, lista, ajuda) => ({ chave, nome, ajuda, mediana: arred(mediana(lista), 1), media: arred(media(lista), 1), n: lista.filter((x) => x != null).length });

  // --- entrega no prazo (prazo de entrega da proposta, contado da aprovação do pedido)
  const hojeMs = hoje.getTime();
  let comPrazo = 0; let noPrazo = 0;
  const atrasados = [];
  for (const p of aprovados.filter((x) => x.tipo !== 'servico' && num(x.prazo_entrega_dias) > 0)) {
    const limite = tempo(p.aprovado_em) + (num(p.prazo_entrega_dias) + 1) * DIA; // até o fim do último dia
    const ch = tempo(chegada.get(p.id));
    if (ch != null) { comPrazo += 1; if (ch <= limite) noPrazo += 1; } else if (hojeMs > limite) {
      atrasados.push({ id: p.id, numero: p.numero, fornecedor: p.fornecedor, valor: p.valor, dias_atraso: Math.floor((hojeMs - limite) / DIA) + 1 });
    }
  }

  // --- conferência no recebimento (itens com divergência)
  const idsPeriodo = new Set(aprovados.map((p) => p.id));
  const conferidos = (d.conferencias || []).filter((c) => idsPeriodo.has(c.pedido_id) && c.divergencia);
  const divergentes = conferidos.filter((c) => c.divergencia !== 'ok');

  // --- abertos agora (não dependem do período)
  const abertos = {
    sol_em_aprovacao: solicitacoes.filter((s) => s.status === 'em_aprovacao').length,
    sol_aguardando_compra: solicitacoes.filter((s) => ['aprovada', 'em_cotacao'].includes(s.status)).length,
    pedidos_em_aprovacao: todos.filter((p) => p.status === 'em_aprovacao').length,
    valor_em_aprovacao: arred(todos.filter((p) => p.status === 'em_aprovacao').reduce((s, p) => s + p.valor, 0)),
    a_receber: todos.filter((p) => APROVADOS.includes(p.status) && p.tipo !== 'servico' && !chegada.has(p.id)).length,
  };

  // --- por mês (fluxo × direto)
  const meses = new Map();
  for (const p of aprovados) {
    const m = mesDe(p.aprovado_em);
    const g = meses.get(m) || { mes: m, fluxo: 0, direto: 0, n_fluxo: 0, n_direto: 0 };
    if (p.direto) { g.direto += p.valor; g.n_direto += 1; } else { g.fluxo += p.valor; g.n_fluxo += 1; }
    meses.set(m, g);
  }

  // --- rankings
  const fornecedores = agrupar(aprovados, (p) => (p.documento || p.fornecedor || '').toString().trim() || null, (p) => p.fornecedor || p.documento);
  const top5 = fornecedores.slice(0, 5).reduce((s, f) => s + f.valor, 0);
  const compradores = agrupar(fluxo, (p) => p.lancado_por || null, (p) => p.lancado_por).map((g) => {
    const deles = fluxo.filter((p) => p.lancado_por === g.chave);
    return { ...g, economia: arred(deles.reduce((s, p) => s + (economiaPorPedido.get(p.id) || 0), 0)),
      ciclo_mediano: arred(mediana(deles.map((p) => { const s = solPorId.get(p.solicitacao_id); return s ? dias(s.enviado_em, p.aprovado_em) : null; })), 1) };
  });
  const urgentes = solPeriodo.filter((s) => ['urgente', 'alta'].includes(s.prioridade)).length;
  const r2 = (l) => l.map((g) => ({ ...g, valor: arred(g.valor), pct: pct(g.valor, valorTotal),
    tipos: g.tipos && Object.fromEntries(Object.entries(g.tipos).map(([k, v]) => [k, { n: v.n, valor: arred(v.valor) }])) }));

  return {
    periodo: per,
    fazendas: [...new Set((d.pedidos || []).map((p) => p.fazenda_id).concat((d.solicitacoes || []).map((s) => s.fazenda_id)).filter((x) => x != null).map(String))]
      .map((id) => ({ id, nome: nomeFazenda.get(id) || `Fazenda ${id}` })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    resumo: {
      valor: arred(valorTotal), pedidos: aprovados.length, ticket: aprovados.length ? arred(valorTotal / aprovados.length) : null,
      fornecedores: fornecedores.length, solicitacoes: solPeriodo.length, urgentes, pct_urgentes: pct(urgentes, solPeriodo.length),
      reprovados: todos.filter((p) => p.status === 'reprovado' && noPeriodo(p.criado_em, per)).length,
      cancelados: todos.filter((p) => p.status === 'cancelado' && noPeriodo(p.criado_em, per)).length,
    },
    fora: {
      referencia: REFERENCIA_FORA,
      n: diretos.length, valor: arred(valorDireto), pct_n: pct(diretos.length, aprovados.length), pct_valor: pct(valorDireto, valorTotal),
      por_responsavel: r2(agrupar(diretos, (p) => p.responsavel || 'Sem responsável')),
      por_lancador: r2(agrupar(diretos, (p) => p.lancado_por || '–')),
      lista: diretos.sort((a, b) => String(b.aprovado_em).localeCompare(String(a.aprovado_em))).map((p) => ({
        id: p.id, numero: p.numero, fornecedor: p.fornecedor, valor: arred(p.valor), responsavel: p.responsavel || null, lancado_por: p.lancado_por || null,
        lancado_em: p.criado_em, nota_numero: p.nota_numero || null, nota_emissao: p.nota_emissao || null,
        fazenda: nomeFazenda.get(String(p.fazenda_id)) || null, tipo: p.tipo, maquina: p.maquina || null, observacao: p.observacao || null,
      })),
    },
    concorrencia: {
      pedidos: fluxo.length, media_propostas: arred(media(propostas), 1),
      sem: { n: diretos.length, valor: arred(valorDireto), pct_valor: pct(valorDireto, valorTotal) },
      uma: { ...faixas.uma, valor: arred(faixas.uma.valor), pct_valor: pct(faixas.uma.valor, valorTotal) },
      duas: { ...faixas.duas, valor: arred(faixas.duas.valor), pct_valor: pct(faixas.duas.valor, valorTotal) },
      tres: { ...faixas.tres, valor: arred(faixas.tres.valor), pct_valor: pct(faixas.tres.valor, valorTotal) },
      regra: {
        minimo: regra.minimo, a_partir_de: regra.a_partir_de,
        sujeitos: sujeitos.length, valor_sujeito: arred(soma(sujeitos)),
        conformes: conformes.length, valor_conforme: arred(soma(conformes)), pct_valor: pct(soma(conformes), soma(sujeitos)), pct_n: pct(conformes.length, sujeitos.length),
        dispensados: fluxo.length - sujeitos.length, valor_dispensado: arred(soma(fluxo) - soma(sujeitos)),
        fora: foraDaRegra.sort((a, b) => b.valor - a.valor).map((p) => ({ id: p.id, numero: p.numero, fornecedor: p.fornecedor, valor: arred(p.valor),
          propostas: ctx.respostas.get(p.cotacao_id) || 0, comprador: p.lancado_por || null, aprovado_em: p.aprovado_em })),
      },
    },
    economia: { valor: arred(economia), base: arred(baseEconomia), pct: pct(economia, baseEconomia), itens: itensEconomia, acima_menor: acimaMenor,
      itens_acima: itensAcima.sort((a, b) => b.diferenca - a.diferenca) },
    ciclo: {
      etapas: [
        etapa('aprov_sol', 'Aprovação da solicitação', tAprovSol, 'do envio da solicitação à aprovação'),
        etapa('cotacao', 'Cotação e mapa', tCotacao, 'da solicitação aprovada ao pedido gerado'),
        etapa('aprov_ped', 'Aprovação do pedido', tAprovPed, 'do pedido gerado ao pedido aprovado'),
        etapa('entrega', 'Entrega do fornecedor', tEntrega, 'do pedido aprovado à primeira entrada (CD ou fazenda)'),
      ],
      pedido: etapa('pedido', 'Solicitação → pedido aprovado', tPedido, 'do envio da solicitação ao pedido aprovado'),
    },
    entrega: { com_prazo: comPrazo, no_prazo: noPrazo, pct: pct(noPrazo, comPrazo), atrasados: atrasados.sort((a, b) => b.dias_atraso - a.dias_atraso) },
    conferencia: { itens: conferidos.length, divergentes: divergentes.length, pct: pct(divergentes.length, conferidos.length) },
    sem_nf: (() => { const l = aprovados.filter((p) => p.status === 'aprovado' && !p.nota_chave); return { n: l.length, valor: arred(l.reduce((s, p) => s + p.valor, 0)) }; })(),
    abertos,
    meses: [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes)).map((m) => ({ ...m, fluxo: arred(m.fluxo), direto: arred(m.direto) })),
    fornecedores: r2(fornecedores), concentracao_top5: pct(top5, valorTotal),
    compradores: r2(compradores),
    // máquina: Aplicação direta e Serviço, por código do imobilizado. Estoque não entra: lá a máquina é só referência da compra.
    maquinas: r2(agrupar(aprovados.filter((p) => ['aplicacao', 'servico'].includes(p.tipo)), (p) => (p.maquina ? p.maquina_codigo || p.maquina : null), (p) => (p.maquina_codigo ? `${p.maquina_codigo} · ${p.maquina}` : p.maquina))),
    por_fazenda: r2(agrupar(aprovados, (p) => (p.fazenda_id == null ? null : String(p.fazenda_id)), (p) => nomeFazenda.get(String(p.fazenda_id)) || `Fazenda ${p.fazenda_id}`)),
    categorias: categoriasDosItens(aprovados, d.pedItens || []),
  };
}

module.exports = { carregarDados, montarIndicadores, periodo, regraConcorrencia, REFERENCIA_FORA, REGRA_CONCORRENCIA };
