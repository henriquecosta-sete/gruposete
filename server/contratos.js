'use strict';
/**
 * Contratos de venda (SSCrop: /sale_contracts com sale_contract_finalized=all).
 *
 * A SSCrop entrega o contrato já consolidado: quantidade vendida e entregue (kg; a entregue é a soma das cargas
 * ligadas ao contrato), valor original na moeda da venda e as parcelas da venda (vencimentos e se cada uma já foi
 * recebida). Aqui só se calcula o que a tela precisa:
 *
 * - quantidades na unidade do produto: algodão em pluma em @ (15 kg), caroço em t, grãos em sc (60 kg);
 * - saldo a entregar, % entregue e preço por unidade (sem preço quando o contrato foi lançado com quantidade 1,
 *   só pelo valor);
 * - recebimento: à vista, quitado, a receber ou em atraso (parcela vencida e não recebida);
 * - resumo financeiro: valor do contrato, SENAR (`senarPct`, padrão 0,2%) e líquido, na moeda da venda e em R$;
 * - baixado no financeiro: parcelas pagas da receita (/debt_credits), na moeda da venda e em R$ (o que entrou de
 *   fato; em dólar, pelo câmbio de cada baixa); a receber = parcelas em aberto, em R$ pela cotação do contrato;
 * - valor do contrato sempre bruto (sem descontar o SENAR): parte dos contratos é lançada na SSCrop já líquida
 *   (ver `lancadoLiquido`); esses voltam ao valor de contrato (valor ÷ (1 − 0,2%)) e o lançado fica em `valor_lancado`;
 * - resumo por produto, com valores separados por moeda;
 * - corretora (só algodão em pluma): tirada das observações da venda ("CORRETORA: BTG PACTUAL"), ver server/sync.js;
 * - valor em reais: contratos em US$ convertidos pelo dólar futuro do vencimento da próxima parcela em aberto
 *   (já vencido, quitado ou à vista: PTAX). Ver server/cambio.js. O total em R$ soma reais + dólar convertido.
 */

const { escolherCotacao } = require('./cambio');

const arred = (v, casas = 2) => {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
};
const num = (v) => (v == null || v === '' ? 0 : Number(v) || 0);
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Unidade de venda do produto: { sigla, kg }. */
function unidadeProduto(produto, { pesoSaca = 60, pesoArroba = 15 } = {}) {
  const p = normalizar(produto);
  if (/caroco/.test(p)) return { sigla: 't', kg: 1000 };
  if (/algod/.test(p)) return { sigla: '@', kg: pesoArroba };
  return { sigla: 'sc', kg: pesoSaca };
}

/** "U$" → "US$"; "R$" fica; outras (ex.: SCS, venda em sacas) ficam como vieram. */
function moedaDe(simbolo) {
  const m = String(simbolo || '').trim();
  if (/^u\$|^us\$|^usd$/i.test(m)) return 'US$';
  if (/^r\$|^brl$/i.test(m)) return 'R$';
  return m || '?';
}

const ORDEM_MOEDA = (m) => ({ 'R$': 0, 'US$': 1 }[m] ?? 2);

const lista = (v) => {
  if (Array.isArray(v)) return v;
  if (v == null || v === '') return null;
  try {
    const r = JSON.parse(v);
    return Array.isArray(r) ? r : null;
  } catch {
    return null;
  }
};

/** Casas decimais do número (0, 1 ou 2; 3 = mais que 2), aceitando a diferença `tol` (arredondamento do total). */
function casas(v, tol = 1e-9) {
  for (let d = 0; d <= 2; d += 1) if (Math.abs(v - Math.round(v * 10 ** d) / 10 ** d) <= tol) return d;
  return 3;
}

/**
 * O contrato foi lançado na SSCrop já sem o SENAR? Só quando as observações falam em SENAR e o preço por unidade com
 * o SENAR de volta é "mais redondo" que o lançado. Ex.: ICOL 480,8 t por R$ 419.858,60 = R$ 873,25/t lançado,
 * ÷ 0,998 = R$ 420.700,00 = R$ 875,00/t (contrato). Lançados brutos (R$ 900,00/t, 124,00/sc) ficam como estão.
 */
function lancadoLiquido({ valor, quantidade, notas, senarPct }) {
  if (!(valor > 0) || !(quantidade > 0) || !(senarPct > 0) || !/senar/i.test(String(notas || ''))) return false;
  const fator = 1 - senarPct / 100;
  // 1 centavo no total lançado (arredondado) vira esta diferença no preço por unidade.
  const tol = 0.011 / quantidade;
  return casas(valor / fator / quantidade, tol / fator) < casas(valor / quantidade, tol);
}

/** Linha da tabela sscrop_contratos_venda → contrato calculado. `hoje` é AAAA-MM-DD. */
function calcularContrato(c, { hoje, cotacoes = [], senarPct = 0.2, ...unidades }) {
  const u = unidadeProduto(c.produto, unidades);
  const vendidoKg = num(c.quantidade_vendida);
  const entregueKg = num(c.quantidade_entregue);
  // Quantidade simbólica (1 kg): o contrato foi lançado só pelo valor.
  const temQuantidade = vendidoKg > 1;
  const vendido = vendidoKg / u.kg;
  const valorLancado = num(c.valor);
  const semSenar = temQuantidade && ['R$', 'US$'].includes(moedaDe(c.moeda))
    && lancadoLiquido({ valor: valorLancado, quantidade: vendido, notas: c.observacoes, senarPct });
  const valor = semSenar ? valorLancado / (1 - senarPct / 100) : valorLancado;

  const vencimentos = lista(c.vencimentos) || [];
  const recebidos = lista(c.recebidos) || [];
  const parcelas = vencimentos.map((data, i) => ({ data: String(data).slice(0, 10), recebida: recebidos[i] === true || recebidos[i] === 1 }));
  const emAberto = parcelas.filter((p) => !p.recebida);
  const vencidas = emAberto.filter((p) => p.data < hoje);
  const recebimento = parcelas.length === 0 ? 'à vista'
    : emAberto.length === 0 ? 'quitado'
      : vencidas.length ? 'em atraso' : 'a receber';

  // Data do pagamento para o câmbio: próxima parcela em aberto; sem parcela em aberto, o último vencimento.
  const dataPagamento = emAberto.length ? emAberto[0].data : (parcelas.length ? parcelas[parcelas.length - 1].data : null);
  const moeda = moedaDe(c.moeda);
  // Mesma cotação nos dois sentidos: US$ → R$ (multiplica) e R$ → US$ (divide).
  const cotacao = ['R$', 'US$'].includes(moeda) ? escolherCotacao(cotacoes, dataPagamento, hoje) : null;
  const fin = c.baixado != null;
  const valorBrl = moeda === 'R$' ? valor : moeda === 'US$' && cotacao ? valor * cotacao.valor : null;
  const valorUsd = moeda === 'US$' ? valor : moeda === 'R$' && cotacao ? valor / cotacao.valor : null;

  const pct = temQuantidade ? (entregueKg / vendidoKg) * 100 : null;
  const entrega = !temQuantidade ? 'sem quantidade'
    : entregueKg <= 0 ? 'a entregar'
      : entregueKg >= vendidoKg ? 'entregue' : 'em entrega';

  return {
    id: c.id,
    venda_id: c.venda_id,
    documento: c.documento,
    data: c.data_contrato,
    cliente: c.cliente,
    // Corretora só nos contratos de algodão em pluma; nos outros produtos não se usa.
    corretora: u.sigla === '@' && c.corretora ? String(c.corretora).trim() : null,
    produto: String(c.produto || '').trim(),
    safra: c.safra,
    fazenda: String(c.fazenda || '').trim(),
    finalizado: Number(c.finalizado) === 1,
    situacao: Number(c.finalizado) === 1 ? 'finalizado' : 'ativo',
    moeda,
    valor: arred(valor),
    valor_lancado: arred(valorLancado),
    senar_ja_descontado: semSenar,
    valor_brl: valorBrl == null ? null : arred(valorBrl),
    valor_usd: valorUsd == null ? null : arred(valorUsd),
    cotacao,
    unidade: u.sigla,
    vendido_kg: arred(vendidoKg),
    entregue_kg: arred(entregueKg),
    vendido: temQuantidade ? arred(vendido) : null,
    entregue: arred(entregueKg / u.kg),
    a_entregar: temQuantidade ? arred(Math.max(0, vendidoKg - entregueKg) / u.kg) : null,
    entregue_a_mais: temQuantidade && entregueKg > vendidoKg ? arred((entregueKg - vendidoKg) / u.kg) : 0,
    pct_entregue: pct == null ? null : arred(pct, 1),
    entrega_compartilhada: c.entrega_compartilhada || 0,
    entrega,
    // Preço só em dinheiro (R$ ou US$); venda paga em sacas (SCS) não tem preço por unidade.
    preco: temQuantidade && valor > 0 && ['R$', 'US$'].includes(moedaDe(c.moeda)) ? arred(valor / vendido) : null,
    parcelas: parcelas.length,
    parcelas_recebidas: parcelas.length - emAberto.length,
    parcelas_vencidas: vencidas.length,
    proximo_vencimento: emAberto.length ? emAberto[0].data : null,
    recebimento,
    lista_parcelas: parcelas,
    financeiro: financeiro(valor, valorBrl, senarPct),
    // Baixado no financeiro (parcelas pagas na SSCrop). null: a receita ainda não foi lida.
    baixado: fin ? arred(num(c.baixado)) : null,
    baixado_brl: fin ? arred(num(c.baixado_brl)) : null,
    a_receber: fin ? arred(num(c.a_receber)) : null,
    a_receber_brl: !fin ? null : moeda === 'R$' ? arred(num(c.a_receber)) : cotacao ? arred(num(c.a_receber) * cotacao.valor) : null,
    pct_baixado: fin && num(c.baixado) + num(c.a_receber) > 0 ? arred((num(c.baixado) / (num(c.baixado) + num(c.a_receber))) * 100, 1) : null,
    ultima_baixa: fin ? c.ultima_baixa || null : null,
  };
}

/** Valor do contrato, SENAR e líquido; em R$ também quando a venda é em outra moeda (mesma cotação). */
function financeiro(valor, valorBrl, senarPct) {
  const senar = (v) => (v == null ? null : arred((v * senarPct) / 100));
  return {
    senar_pct: senarPct,
    valor: arred(valor),
    senar: senar(valor),
    liquido: arred(valor - senar(valor)),
    valor_brl: valorBrl == null ? null : arred(valorBrl),
    senar_brl: senar(valorBrl),
    liquido_brl: valorBrl == null ? null : arred(valorBrl - senar(valorBrl)),
  };
}

function resumirPorProduto(contratos, unidades) {
  const grupos = new Map();
  for (const c of contratos) {
    if (!grupos.has(c.produto)) {
      grupos.set(c.produto, { produto: c.produto, unidade: c.unidade, valor_brl: 0, baixado_brl: 0, a_receber_brl: 0, contratos: 0, vendido_kg: 0, entregue_kg: 0, a_entregar_kg: 0, moedas: new Map() });
    }
    const g = grupos.get(c.produto);
    g.contratos += 1;
    g.valor_brl += c.valor_brl || 0;
    g.baixado_brl += c.baixado_brl || 0;
    g.a_receber_brl += c.a_receber_brl || 0;
    g.entregue_kg += c.entregue_kg;
    if (c.vendido != null) {
      g.vendido_kg += c.vendido_kg;
      g.a_entregar_kg += Math.max(0, c.vendido_kg - c.entregue_kg);
    }
    if (!g.moedas.has(c.moeda)) g.moedas.set(c.moeda, { moeda: c.moeda, valor: 0, valor_com_qtd: 0, qtd: 0 });
    const m = g.moedas.get(c.moeda);
    m.valor += c.valor;
    if (c.preco != null) { m.valor_com_qtd += c.valor; m.qtd += c.vendido; }
  }
  return [...grupos.values()].map((g) => {
    const porUnidade = (kg) => kg / unidadeProduto(g.produto, unidades).kg;
    return {
      produto: g.produto,
      unidade: g.unidade,
      contratos: g.contratos,
      vendido: arred(porUnidade(g.vendido_kg)),
      vendido_kg: arred(g.vendido_kg),
      entregue: arred(porUnidade(g.entregue_kg)),
      a_entregar: arred(porUnidade(g.a_entregar_kg)),
      // Entregue a mais num contrato não compensa o que falta em outro.
      valor_brl: arred(g.valor_brl),
      baixado_brl: arred(g.baixado_brl),
      a_receber_brl: arred(g.a_receber_brl),
      pct_entregue: g.vendido_kg > 0 ? arred(((g.vendido_kg - g.a_entregar_kg) / g.vendido_kg) * 100, 1) : null,
      valores: [...g.moedas.values()]
        .map((m) => ({ moeda: m.moeda, valor: arred(m.valor), preco_medio: m.qtd > 0 ? arred(m.valor_com_qtd / m.qtd) : null }))
        .sort((a, b) => ORDEM_MOEDA(a.moeda) - ORDEM_MOEDA(b.moeda)),
    };
  }).sort((a, b) => b.contratos - a.contratos || a.produto.localeCompare(b.produto));
}

const SEM_CORRETORA = '(sem corretora)';

/**
 * Resumo por grupo (`campo`: 'cliente' ou 'corretora'): quantidades por produto (cada uma na sua unidade), valores
 * por moeda, totais convertidos (R$ e US$), andamento da entrega em kg e recebimento (contratos em atraso, próximo
 * vencimento). No resumo por corretora, também os clientes. Ordem: maior valor total em R$ primeiro.
 */
function resumirPor(contratos, hoje, campo, nomeDe) {
  const grupos = new Map();
  for (const c of contratos) {
    const nome = nomeDe(c);
    if (!grupos.has(nome)) {
      grupos.set(nome, { nome, contratos: 0, vendido_kg: 0, a_entregar_kg: 0, valor_brl: 0, valor_usd: 0, baixado_brl: 0, a_receber_brl: 0,
        em_atraso: 0, proximo_vencimento: null, produtos: new Map(), moedas: new Map(), clientes: new Set() });
    }
    const g = grupos.get(nome);
    g.contratos += 1;
    g.valor_brl += c.valor_brl || 0;
    g.valor_usd += c.valor_usd || 0;
    g.baixado_brl += c.baixado_brl || 0;
    g.a_receber_brl += c.a_receber_brl || 0;
    g.clientes.add(String(c.cliente || '').trim());
    if (c.recebimento === 'em atraso') g.em_atraso += 1;
    if (c.proximo_vencimento && c.proximo_vencimento >= hoje && (!g.proximo_vencimento || c.proximo_vencimento < g.proximo_vencimento)) {
      g.proximo_vencimento = c.proximo_vencimento;
    }
    g.moedas.set(c.moeda, (g.moedas.get(c.moeda) || 0) + c.valor);
    if (!g.produtos.has(c.produto)) g.produtos.set(c.produto, { produto: c.produto, unidade: c.unidade, vendido: 0, vendido_kg: 0, entregue: 0, a_entregar: 0 });
    const p = g.produtos.get(c.produto);
    p.entregue += c.entregue || 0;
    if (c.vendido != null) {
      p.vendido += c.vendido;
      p.vendido_kg += c.vendido_kg;
      p.a_entregar += c.a_entregar || 0;
      g.vendido_kg += c.vendido_kg;
      g.a_entregar_kg += Math.max(0, c.vendido_kg - c.entregue_kg);
    }
  }
  return [...grupos.values()].map((g) => ({
    [campo]: g.nome,
    contratos: g.contratos,
    ...(campo === 'corretora' ? { clientes: [...g.clientes].filter(Boolean).sort((a, b) => a.localeCompare(b, 'pt-BR')) } : {}),
    produtos: [...g.produtos.values()]
      .map((p) => ({ ...p, vendido: arred(p.vendido), vendido_kg: arred(p.vendido_kg), entregue: arred(p.entregue), a_entregar: arred(p.a_entregar) }))
      .sort((a, b) => a.produto.localeCompare(b.produto)),
    pct_entregue: g.vendido_kg > 0 ? arred(((g.vendido_kg - g.a_entregar_kg) / g.vendido_kg) * 100, 1) : null,
    valores: [...g.moedas.entries()].map(([moeda, valor]) => ({ moeda, valor: arred(valor) }))
      .sort((a, b) => ORDEM_MOEDA(a.moeda) - ORDEM_MOEDA(b.moeda)),
    valor_brl: arred(g.valor_brl),
    valor_usd: arred(g.valor_usd),
    baixado_brl: arred(g.baixado_brl),
    a_receber_brl: arred(g.a_receber_brl),
    em_atraso: g.em_atraso,
    proximo_vencimento: g.proximo_vencimento,
  })).sort((a, b) => (a[campo] === SEM_CORRETORA) - (b[campo] === SEM_CORRETORA)
    || b.valor_brl - a.valor_brl || a[campo].localeCompare(b[campo]));
}

const resumirPorCliente = (contratos, hoje) => resumirPor(contratos, hoje, 'cliente', (c) => String(c.cliente || '(sem cliente)').trim());

/** Resumo por corretora: só os contratos de algodão em pluma; os sem corretora ficam juntos, no fim. */
const resumirPorCorretora = (contratos, hoje) => resumirPor(contratos.filter((c) => c.unidade === '@'), hoje, 'corretora',
  (c) => c.corretora || SEM_CORRETORA);

/**
 * @param linhas  linhas de sscrop_contratos_venda (já filtradas)
 * @param opcoes  { hoje: 'AAAA-MM-DD', pesoSaca, pesoArroba }
 */
function montarContratos(linhas, opcoes = {}) {
  const hoje = opcoes.hoje || new Date().toLocaleDateString('sv-SE'); // data local, AAAA-MM-DD
  const contratos = linhas
    .map((l) => calcularContrato(l, { ...opcoes, hoje }))
    .sort((a, b) => Number(a.finalizado) - Number(b.finalizado) || String(b.data).localeCompare(String(a.data)) || b.id - a.id);

  const valores = new Map();
  for (const c of contratos) valores.set(c.moeda, arred((valores.get(c.moeda) || 0) + c.valor));
  const em30 = new Date(`${hoje}T00:00:00Z`);
  em30.setUTCDate(em30.getUTCDate() + 30);
  const limite = em30.toISOString().slice(0, 10);

  const ptax = (opcoes.cotacoes || []).find((x) => x.tipo === 'ptax');
  const futuro = (opcoes.cotacoes || []).find((x) => x.tipo === 'futuro');
  const emDolar = contratos.filter((c) => c.moeda === 'US$');
  const emReal = contratos.filter((c) => c.moeda === 'R$');
  return {
    hoje,
    senar_pct: opcoes.senarPct ?? 0.2,
    dolar: {
      ptax: ptax ? { valor: Number(ptax.valor), data: ptax.referencia } : null,
      futuro_consultado_em: futuro ? futuro.referencia : null,
    },
    totais: {
      // Reais + dólar convertido. Venda paga em sacas (SCS) fica fora.
      valor_brl: arred(contratos.reduce((s, c) => s + (c.valor_brl || 0), 0)),
      dolar_em_brl: arred(emDolar.reduce((s, c) => s + (c.valor_brl || 0), 0)),
      dolar_sem_cotacao: emDolar.filter((c) => c.valor_brl == null).length,
      // Dólares + reais convertidos (mesma regra de cotação).
      valor_usd: arred(contratos.reduce((s, c) => s + (c.valor_usd || 0), 0)),
      real_em_usd: arred(emReal.reduce((s, c) => s + (c.valor_usd || 0), 0)),
      real_sem_cotacao: emReal.filter((c) => c.valor_usd == null).length,
      baixado_brl: arred(contratos.reduce((s, c) => s + (c.baixado_brl || 0), 0)),
      a_receber_brl: arred(contratos.reduce((s, c) => s + (c.a_receber_brl || 0), 0)),
      tem_dolar: emDolar.length > 0,
      contratos: contratos.length,
      ativos: contratos.filter((c) => !c.finalizado).length,
      finalizados: contratos.filter((c) => c.finalizado).length,
      valores: [...valores.entries()].map(([moeda, valor]) => ({ moeda, valor })).sort((a, b) => ORDEM_MOEDA(a.moeda) - ORDEM_MOEDA(b.moeda)),
      em_atraso: contratos.filter((c) => c.recebimento === 'em atraso').length,
      vencendo_30_dias: contratos.filter((c) => c.proximo_vencimento && c.proximo_vencimento >= hoje && c.proximo_vencimento <= limite).length,
      a_entregar: contratos.filter((c) => !c.finalizado && c.a_entregar > 0).length,
    },
    por_produto: resumirPorProduto(contratos, opcoes),
    por_corretora: resumirPorCorretora(contratos, hoje),
    por_cliente: resumirPorCliente(contratos, hoje),
    contratos,
  };
}

/**
 * Lançamentos do mesmo contrato (mesmo nº, cliente e produto) dividem as entregas: na SSCrop um complemento de
 * contrato é outro lançamento (ex.: 250626 de 4.000 t + 91 t), mas as cargas ficam ligadas a um só. A entrega
 * somada é distribuída do lançamento mais antigo para o mais novo, até o vendido de cada um; o que sobrar fica no
 * último com quantidade (lançamento só pelo valor não recebe carga). Rodar antes dos filtros, para o grupo estar inteiro. Marca `entrega_compartilhada` (nº de lançamentos).
 */
function compensarEntregas(linhas) {
  const grupos = new Map();
  for (const l of linhas) {
    const doc = normalizar(l.documento);
    if (!doc) continue;
    const k = `${doc}|${normalizar(l.cliente)}|${normalizar(l.produto)}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(l);
  }
  const ajustadas = new Map();
  for (const g of grupos.values()) {
    if (g.length < 2) continue;
    const ordem = [...g].sort((a, b) => String(a.data_contrato).localeCompare(String(b.data_contrato)) || Number(a.id) - Number(b.id));
    let resto = ordem.reduce((acc, l) => acc + num(l.quantidade_entregue), 0);
    // A sobra (entregue a mais) fica no último lançamento com quantidade; lançamento só pelo valor não recebe carga.
    const comQtd = ordem.filter((l) => num(l.quantidade_vendida) > 1);
    const ultimo = comQtd.length ? comQtd[comQtd.length - 1] : ordem[ordem.length - 1];
    ordem.forEach((l) => {
      const vendido = num(l.quantidade_vendida);
      const parte = l === ultimo ? null : Math.min(resto, vendido > 1 ? vendido : 0);
      if (parte == null) return;
      resto -= parte;
      ajustadas.set(l, { ...l, quantidade_entregue: String(parte), entrega_compartilhada: ordem.length });
    });
    ajustadas.set(ultimo, { ...ultimo, quantidade_entregue: String(Math.max(0, resto)), entrega_compartilhada: ordem.length });
  }
  return linhas.map((l) => ajustadas.get(l) || l);
}

/** Filtros da tela (situação, safras, fazenda, produto, busca por cliente, nº do contrato ou corretora), aplicados às linhas. */
// cliente / corretora: filtros por clique (nome exato como nos resumos; corretora só no algodão em pluma, e
// "(sem corretora)" pega o algodão sem corretora).
function filtrarContratos(linhas, { situacao = 'ativos', safras = [], fazenda = '', produto = '', busca = '', cliente = '', corretora = '' } = {}) {
  const termo = normalizar(busca);
  return linhas.filter((l) => {
    const fin = Number(l.finalizado) === 1;
    if (situacao === 'ativos' && fin) return false;
    if (situacao === 'finalizados' && !fin) return false;
    if (safras.length && !safras.includes(String(l.safra || '').trim())) return false;
    if (fazenda && String(l.fazenda || '').trim() !== fazenda) return false;
    if (produto && String(l.produto || '').trim() !== produto) return false;
    if (cliente && String(l.cliente || '(sem cliente)').trim() !== cliente) return false;
    if (corretora) {
      if (unidadeProduto(l.produto).sigla !== '@') return false;
      if ((l.corretora ? String(l.corretora).trim() : SEM_CORRETORA) !== corretora) return false;
    }
    if (termo && !normalizar(`${l.cliente} ${l.documento} ${unidadeProduto(l.produto).sigla === '@' ? l.corretora || '' : ''}`).includes(termo)) return false;
    return true;
  });
}

module.exports = {
  lancadoLiquido, montarContratos, filtrarContratos, compensarEntregas, calcularContrato, unidadeProduto, moedaDe };
