'use strict';
/**
 * Gestão do algodão (tela Contratos › aba "Gestão do algodão"): cruza os contratos de venda da safra com a área de
 * algodão (talhões dos cultivos de algodão da safra), a produtividade estimada e as compras já fixadas.
 *
 * - Produtividade estimada em @/ha de algodão em caroço (por talhão; sem valor, a padrão da safra) e rendimentos de
 *   pluma e de caroço (semente) sobre o algodão em caroço. Produção: área × produtividade × 15 kg × rendimento.
 * - Produtividade necessária: o vendido (pluma, em @) ÷ área, em pluma e em caroço (÷ rendimento de pluma).
 * - Casamento de datas: cada contrato ativo tem um mês de entrega/recebimento (o do vencimento em aberto; pode ser
 *   movido na tela, sem mexer na SSCrop) e o valor a receber cai nesse mês; as compras fixadas (US$) por mês ao lado,
 *   com o saldo do mês e o acumulado. Contratos em R$ entram à parte (ou convertidos pela cotação do contrato).
 *
 * Funções puras: a tela usa as mesmas (montarCasamento) para recalcular na hora quando um contrato é arrastado.
 */

const { escolherCotacao } = require('./cambio');

const KG_ARROBA = 15;
const PADRAO = { produtividade: 300, rendimento_pluma: 40, rendimento_caroco: 55 };

const arred = (v, casas = 2) => Math.round((Number(v) || 0) * 10 ** casas) / 10 ** casas;
const mesDe = (data) => (data && /^\d{4}-\d{2}/.test(data) ? String(data).slice(0, 7) : null);

/** Mês seguinte ou anterior de "AAAA-MM". */
function somarMes(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Meses de `de` a `ate` (inclusive). */
function mesesEntre(de, ate) {
  const r = [];
  for (let m = de; m <= ate && r.length < 60; m = somarMes(m, 1)) r.push(m);
  return r;
}

/** Mês original do contrato: o vencimento em aberto mais próximo; sem parcela em aberto, o último vencimento. */
function mesOriginal(c) {
  const abertas = (c.lista_parcelas || []).filter((p) => !p.recebida && p.data).map((p) => p.data).sort();
  if (abertas.length) return mesDe(abertas[0]);
  const todas = (c.lista_parcelas || []).map((p) => p.data).filter(Boolean).sort();
  return mesDe(todas[todas.length - 1] || c.proximo_vencimento || c.data);
}

/**
 * Volume: talhões com a produtividade (a do talhão ou a padrão), produção estimada e o que foi vendido. Os talhões em
 * `fora` (desmarcados na tela) ficam na lista, mas não entram na área nem na produção.
 * talhoes: [{ talhao_id, talhao, area }]; produtividades: Map(talhao_id → @/ha caroço); contratos: montarContratos().
 */
function montarVolume(talhoes, contratos, { parametros = PADRAO, produtividades = new Map(), fora = new Set(), mesesEntrega = new Map(), mesesRecebimento = new Map() } = {}) {
  const p = { ...PADRAO, ...Object.fromEntries(Object.entries(parametros || {}).filter(([, v]) => v != null && v !== '')) };
  const rp = Number(p.rendimento_pluma) / 100;
  const rc = Number(p.rendimento_caroco) / 100;
  const linhas = talhoes.map((t) => {
    const propria = produtividades.has(Number(t.talhao_id)) ? Number(produtividades.get(Number(t.talhao_id))) : null;
    const prod = propria ?? Number(p.produtividade);
    const caroco = (Number(t.area) || 0) * prod; // @ de algodão em caroço
    return { talhao_id: Number(t.talhao_id), talhao: t.talhao, area: arred(t.area), produtividade: prod, propria: propria != null,
      incluido: !fora.has(Number(t.talhao_id)), mes_entrega: mesesEntrega.get(Number(t.talhao_id)) || null,
      mes_recebimento: mesesRecebimento.get(Number(t.talhao_id)) || null,
      producao_caroco: arred(caroco, 0), producao_pluma: arred(caroco * rp, 0), producao_semente_t: arred((caroco * KG_ARROBA * rc) / 1000, 1) };
  });
  // só os talhões marcados entram na área e na produção
  const dentro = linhas.filter((l) => l.incluido);
  const area = arred(dentro.reduce((t, l) => t + l.area, 0));
  const somar = (k) => dentro.reduce((t, l) => t + l[k], 0);
  // contratos finalizados na SSCrop (encerrados/cancelados) não contam no vendido
  const ativos = contratos.filter((c) => !c.finalizado);
  const pluma = ativos.filter((c) => c.unidade === '@');
  const semente = ativos.filter((c) => c.unidade === 't');
  const vendidoPluma = pluma.reduce((t, c) => t + (Number(c.vendido) || 0), 0);
  const entreguePluma = pluma.reduce((t, c) => t + (Number(c.entregue) || 0), 0);
  const vendidoSemente = semente.reduce((t, c) => t + (Number(c.vendido) || 0), 0);
  const prodPluma = somar('producao_pluma');
  const necPluma = area > 0 ? vendidoPluma / area : null;
  return {
    parametros: { produtividade: Number(p.produtividade), rendimento_pluma: Number(p.rendimento_pluma), rendimento_caroco: Number(p.rendimento_caroco),
      peso_rolinho: Number(p.peso_rolinho) > 0 ? Number(p.peso_rolinho) : null },
    talhoes: linhas,
    area,
    talhoes_incluidos: dentro.length,
    area_fora: arred(linhas.reduce((t, l) => t + l.area, 0) - area),
    producao: { caroco: arred(somar('producao_caroco'), 0), pluma: arred(prodPluma, 0), semente_t: arred(somar('producao_semente_t'), 1),
      pluma_ha: area > 0 ? arred(prodPluma / area, 1) : null, caroco_ha: area > 0 ? arred(somar('producao_caroco') / area, 1) : null,
      rolinhos: Number(p.peso_rolinho) > 0 ? Math.ceil((somar('producao_caroco') * KG_ARROBA) / Number(p.peso_rolinho)) : null },
    vendido: { pluma: arred(vendidoPluma, 0), pluma_t: arred((vendidoPluma * KG_ARROBA) / 1000, 1), entregue_pluma: arred(entreguePluma, 0),
      semente_t: arred(vendidoSemente, 1), contratos_pluma: pluma.length, contratos_semente: semente.length },
    necessaria: { pluma_ha: necPluma == null ? null : arred(necPluma, 1), caroco_ha: necPluma == null || !rp ? null : arred(necPluma / rp, 1) },
    saldo: { pluma: arred(prodPluma - vendidoPluma, 0), semente_t: arred(somar('producao_semente_t') - vendidoSemente, 1),
      pct_vendido: prodPluma > 0 ? arred((vendidoPluma / prodPluma) * 100, 1) : null },
  };
}

/**
 * Dólar de cada mês (sscrop_dolar): mês passado ou atual → PTAX; mês futuro → o dólar futuro (B3) que vence logo depois
 * do meio do mês (ex.: out/2027 → DOLX27, que vence em 01/11/2027). → { mes: { codigo, tipo, valor, vencimento } }.
 */
function dolarPorMes(cotacoes, meses, hoje) {
  const r = {};
  if (!Array.isArray(cotacoes) || !cotacoes.length) return r;
  for (const m of meses) {
    const ref = hoje && m <= String(hoje).slice(0, 7) ? hoje : `${m}-15`;
    const c = escolherCotacao(cotacoes, ref, hoje || '');
    if (c && c.valor > 0) r[m] = c;
  }
  return r;
}

/**
 * Casamento de datas. contratos: [{ id, moeda, a_receber, a_entregar, unidade, cotacao, mes }] (mes já com o movido);
 * compras: [{ mes, moeda, valor }]. converterReais: contratos (e compras) em R$ entram no US$. Com `cotacoes` (dólar
 * futuro B3 + PTAX), o R$ de cada mês é convertido pelo dólar daquele mês (dolarPorMes); sem, pela cotação do contrato.
 */
function montarCasamento(contratosIn, compras, { converterReais = false, margem = 1, producao = {}, cotacoes = null, hoje = null } = {}) {
  const usados = [...contratosIn.map((c) => c.mes), ...compras.map((c) => c.mes), ...Object.keys(producao)].filter(Boolean).sort();
  if (!usados.length) return { meses: [], linhas: [], totais: null };
  // margem (mês vazio antes e depois) só em volta dos contratos, para poder arrastá-los; compras e produção não pedem margem
  const mesesCtr = contratosIn.map((c) => c.mes).filter(Boolean).sort();
  const ini = [usados[0], ...(mesesCtr.length ? [somarMes(mesesCtr[0], -margem)] : [])].sort()[0];
  const fim = [usados[usados.length - 1], ...(mesesCtr.length ? [somarMes(mesesCtr[mesesCtr.length - 1], margem)] : [])].sort().pop();
  const meses = mesesEntre(ini, fim);
  const dolar = dolarPorMes(cotacoes, meses, hoje);
  // R$ convertido pelo dólar do mês em que o contrato (ou a parte dele) está na grade
  const contratos = contratosIn.map((c) => (c.moeda === 'R$' && dolar[c.mes] ? { ...c, cotacao: dolar[c.mes] } : c));
  const zero = () => Object.fromEntries(meses.map((m) => [m, 0]));
  const receberUsd = zero(); const receberBrl = zero(); const convertido = zero(); const pagarUsd = zero(); const entregas = zero();
  // parte dos contratos em US$ fixada em R$ (fixacao_brl): sai do US$ e vira recebimento em R$ (US$ × câmbio fixado)
  const fixBrl = zero(); const fixUsd = zero();
  const entregasPagam = zero(); // entregas dos contratos que entram no casamento em US$
  for (const c of contratos) {
    if (!c.mes || !(c.mes in receberUsd)) continue;
    const v = Number(c.a_receber) || 0;
    const fx = c.moeda === 'US$' && c.fixacao_brl && c.fixacao_brl.fracao > 0 ? c.fixacao_brl : null;
    if (fx) {
      const usdFix = v * fx.fracao;
      receberUsd[c.mes] += v - usdFix; fixUsd[c.mes] += usdFix; fixBrl[c.mes] += usdFix * fx.cambio;
    } else if (c.moeda === 'US$') receberUsd[c.mes] += v;
    else if (c.moeda === 'R$') {
      receberBrl[c.mes] += v;
      const cot = Number(c.cotacao && c.cotacao.valor) || 0;
      if (cot > 0) convertido[c.mes] += v / cot;
    }
    if (c.unidade === '@') entregas[c.mes] += Number(c.a_entregar) || 0;
    if (c.unidade === '@' && valorUsd(c, { converterReais }) > 0) entregasPagam[c.mes] += Number(c.a_entregar) || 0;
  }
  // pagamentos em duas moedas: US$ (dívidas em dólar) e R$ (compras em R$ e compras em US$ com câmbio travado, que
  // já estão fechadas em reais: US$ × câmbio). No saldo, o R$ entra em US$ pelo dólar do mês (sem dólar do mês: a
  // travada pelo US$ do pedido; a em R$ não entra e fica em `pagar_brl_sem_dolar`)
  const pagarBrl = zero(); const pagarBrlUsd = zero(); const semDolar = zero();
  const travFace = zero(); const travBrl = zero(); const travUsd = zero();
  for (const c of compras) {
    if (!(c.mes in pagarUsd)) continue;
    const v = Number(c.valor) || 0;
    const cambio = Number(c.cambio) || 0;
    const dol = dolar[c.mes] ? dolar[c.mes].valor : 0;
    if ((c.moeda || 'US$') === 'US$' && cambio > 0) {
      const brl = v * cambio;
      const usd = dol ? brl / dol : v;
      travFace[c.mes] += v; travBrl[c.mes] += brl; travUsd[c.mes] += usd;
      pagarBrl[c.mes] += brl; pagarBrlUsd[c.mes] += usd;
    } else if ((c.moeda || 'US$') === 'US$') pagarUsd[c.mes] += v;
    else if (c.moeda === 'R$') {
      pagarBrl[c.mes] += v;
      if (dol) pagarBrlUsd[c.mes] += v / dol; else semDolar[c.mes] += v;
    }
  }
  const preco = precoMedioUsd(contratos, { converterReais });
  let acumulado = 0; let acumuladoBrl = 0; let acumuladoTotal = 0; let plumaAcum = 0; let prodAcum = 0;
  const linhas = meses.map((m) => {
    const dol = dolar[m] ? dolar[m].valor : 0;
    // fixado em R$: no saldo em US$ pelo dólar do mês (sem dólar do mês: o US$ da parte fixada)
    const fixEmUsd = fixBrl[m] ? (dol ? fixBrl[m] / dol : fixUsd[m]) : 0;
    const entra = receberUsd[m] + fixEmUsd + convertido[m]; // tudo o que entra no mês, em US$ (R$ ÷ dólar do mês)
    const pagaTotal = pagarUsd[m] + pagarBrlUsd[m]; // tudo o que se paga no mês, em US$
    // contas separadas: US$ = só o que é em dólar; R$ = só o que é em reais (fixado em R$, contratos em R$ se contados,
    // compras em R$ e travadas); contratos em R$ sempre entram na conta em R$; total = as duas juntas em US$ (R$ ÷ dólar do mês)
    const saldoUsd = receberUsd[m] - pagarUsd[m];
    acumulado += saldoUsd;
    const entraBrl = fixBrl[m] + receberBrl[m]; // fixado em R$ + contratos em R$
    const saldoBrl = entraBrl - pagarBrl[m];
    acumuladoBrl += saldoBrl;
    const saldo = entra - pagaTotal;
    acumuladoTotal += saldo;
    // pluma (@) que precisa ser entregue para pagar as compras do mês, pelo preço médio em US$ dos contratos
    const paraPagar = preco ? pagaTotal / preco : 0;
    plumaAcum += entregasPagam[m] - paraPagar;
    // produção dos talhões com entrega no mês (pela data de entrega de cada talhão) − pluma para pagar, acumulado
    const prod = Number(producao[m]) || 0;
    prodAcum += prod - paraPagar;
    return { mes: m, receber_usd: arred(receberUsd[m]), receber_brl: arred(receberBrl[m]), receber_brl_em_usd: arred(convertido[m]),
      entradas_usd: arred(entra), entradas_brl: arred(entraBrl),
      receber_fixado_brl: arred(fixBrl[m]), receber_fixado_usd: arred(fixUsd[m]), receber_fixado_em_usd: arred(fixEmUsd),
      // compras_usd: tudo o que se paga no mês em US$ (dólar + R$ ÷ dólar do mês); pagar_usd / pagar_brl: por moeda
      compras_usd: arred(pagaTotal), pagar_usd: arred(pagarUsd[m]), pagar_brl: arred(pagarBrl[m]), pagar_brl_em_usd: arred(pagarBrlUsd[m]),
      pagar_brl_sem_dolar: arred(semDolar[m]), compras_brl: arred(pagarBrl[m]),
      travado_usd_pedido: arred(travFace[m]), travado_brl: arred(travBrl[m]), travado_usd: arred(travUsd[m]), saldo_usd: arred(saldoUsd), acumulado_usd: arred(acumulado),
      saldo_brl: arred(saldoBrl), acumulado_brl: arred(acumuladoBrl), saldo_total_usd: arred(saldo), acumulado_total_usd: arred(acumuladoTotal),
      entregas_pluma: arred(entregas[m], 0), pluma_para_pagar: arred(paraPagar, 0), pluma_acumulada: arred(plumaAcum, 0),
      producao_pluma: arred(prod, 0), producao_acumulada: arred(prodAcum, 0),
      dolar: dolar[m] ? arred(dolar[m].valor, 4) : null, dolar_codigo: dolar[m] ? dolar[m].codigo : null, dolar_tipo: dolar[m] ? dolar[m].tipo : null };
  });
  const soma = (k) => arred(linhas.reduce((t, l) => t + l[k], 0));
  const comprasTotal = soma('compras_usd');
  // cobertura no tempo: das compras, quanto já tem recebimento em US$ até o mês do pagamento
  let caixa = 0; let coberto = 0;
  for (const l of linhas) {
    caixa += l.entradas_usd;
    const paga = Math.min(caixa, l.compras_usd);
    coberto += paga; caixa -= paga;
  }
  // dólar médio: ponderado pelos R$ convertidos (o que de fato vira US$ na conta); sem R$, a média simples dos meses com
  // recebimento ou pagamento
  const brlConv = linhas.reduce((t, l) => t + (l.receber_brl_em_usd ? l.receber_brl : 0), 0);
  const usdConv = linhas.reduce((t, l) => t + (l.receber_brl_em_usd || 0), 0);
  const comMov = linhas.filter((l) => l.dolar && (l.entradas_usd || l.compras_usd || l.receber_brl));
  const dolarMedio = brlConv > 0 && usdConv > 0 ? brlConv / usdConv
    : comMov.length ? comMov.reduce((t, l) => t + l.dolar, 0) / comMov.length : null;
  return {
    meses,
    linhas,
    totais: { dolar_medio: dolarMedio ? arred(dolarMedio, 4) : null, dolar_medio_base: brlConv > 0 && usdConv > 0 ? 'ponderado' : comMov.length ? 'simples' : null, receber_usd: soma('receber_usd'), receber_brl: soma('receber_brl'), receber_brl_em_usd: soma('receber_brl_em_usd'),
      entradas_usd: soma('entradas_usd'), compras_usd: comprasTotal, compras_brl: soma('compras_brl'),
      pagar_usd: soma('pagar_usd'), pagar_brl: soma('pagar_brl'), pagar_brl_em_usd: soma('pagar_brl_em_usd'), pagar_brl_sem_dolar: soma('pagar_brl_sem_dolar'),
      entradas_brl: soma('entradas_brl'), saldo_brl: soma('saldo_brl'),
      receber_fixado_brl: soma('receber_fixado_brl'), receber_fixado_usd: soma('receber_fixado_usd'), receber_fixado_em_usd: soma('receber_fixado_em_usd'),
      travado_usd_pedido: soma('travado_usd_pedido'), travado_brl: soma('travado_brl'), travado_usd: soma('travado_usd'), saldo_usd: soma('saldo_usd'), saldo_total_usd: soma('saldo_total_usd'), entregas_pluma: soma('entregas_pluma'),
      preco_medio_usd: preco ? arred(preco, 2) : null, pluma_para_pagar: soma('pluma_para_pagar'), producao_pluma: soma('producao_pluma'),
      meses_sem_producao: linhas.filter((l) => l.producao_acumulada < -0.5).map((l) => l.mes),
      coberto_no_prazo_usd: arred(coberto), pct_coberto_no_prazo: comprasTotal > 0 ? arred((coberto / comprasTotal) * 100, 1) : null,
      meses_descobertos: linhas.filter((l) => l.acumulado_total_usd < -0.005).map((l) => l.mes) },
  };
}

/**
 * Divide os contratos em partes (uma por mês de entrega): com `partes` (divisão feita na tela), cada mês leva a sua
 * fração da pluma e do valor a receber; sem, uma parte só, no mês do contrato. As partes entram no casamento como
 * contratos (id do contrato + parte).
 */
function partesDosContratos(contratos) {
  const r = [];
  for (const c of contratos) {
    const partes = Array.isArray(c.partes) && c.partes.length ? c.partes : [{ mes: c.mes, fracao: 1 }];
    partes.forEach((p, i) => r.push({ ...c, contrato_id: c.id, parte: i, fracao: Number(p.fracao), mes: p.mes, dividido: partes.length > 1,
      a_receber: (Number(c.a_receber) || 0) * Number(p.fracao), a_entregar: (Number(c.a_entregar) || 0) * Number(p.fracao) }));
  }
  return r;
}

/** Valor do contrato no casamento, em US$ (R$ só se converterReais, pela cotação do contrato). */
function valorUsd(c, { converterReais = false } = {}) {
  const v = Number(c.a_receber) || 0;
  if (c.moeda === 'US$') return v;
  const cot = Number(c.cotacao && c.cotacao.valor) || 0;
  return converterReais && c.moeda === 'R$' && cot > 0 ? v / cot : 0;
}

/** Preço do contrato em US$/@ (o preço do contrato; R$ só se converterReais, pela cotação). */
function precoUsd(c, { converterReais = false } = {}) {
  // com valor líquido informado no portal, o preço é o líquido ÷ quantidade (a_receber e a_entregar da peça, na mesma fração)
  const doPortal = c.fonte_valor ? c.fonte_valor !== 'sscrop' : Number(c.valor_liquido) > 0;
  const p = doPortal && Number(c.a_entregar) > 0 ? (Number(c.a_receber) || 0) / Number(c.a_entregar)
    : Number(c.preco) || (Number(c.a_entregar) > 0 ? (Number(c.valor) || Number(c.a_receber) || 0) / Number(c.a_entregar) : 0);
  if (!(p > 0)) return 0;
  if (c.moeda === 'US$') return p;
  const cot = Number(c.cotacao && c.cotacao.valor) || 0;
  return converterReais && c.moeda === 'R$' && cot > 0 ? p / cot : 0;
}

/** Preço médio em US$ por @ de pluma dos contratos a entregar, ponderado pela pluma (para converter compras em pluma). */
function precoMedioUsd(contratos, opcoes = {}) {
  let valor = 0; let qtd = 0;
  for (const c of contratos) {
    const p = precoUsd(c, opcoes);
    if (c.unidade !== '@' || !(p > 0) || !(Number(c.a_entregar) > 0)) continue;
    valor += p * Number(c.a_entregar); qtd += Number(c.a_entregar);
  }
  return qtd > 0 ? valor / qtd : null;
}

/**
 * Sugestão de mês de entrega para cada contrato, para que os pagamentos programados (compras) tenham recebimento até o
 * mês de cada um. Por ordem dos pagamentos: enquanto o recebido até o mês não cobre o pago até o mês, puxa o contrato
 * ainda livre de mês original mais próximo (o que já está antes fica onde está; o que está depois vem para o mês do
 * pagamento), nunca antes de `inicio` (primeiro mês possível de entrega). Contratos que não precisam mudar ficam no mês
 * original. Contratos sem valor em US$ (R$ sem converter) não entram. → Map(id → mês sugerido).
 */
function sugerirMeses(contratos, compras, { converterReais = false, inicio = null, fixos = [] } = {}) {
  // fixos: partes de contratos divididos à mão ({ mes, ...contrato }): não mudam, mas o valor conta como recebido no mês
  const fixosUsd = fixos.map((c) => ({ mes: c.mes, valor: valorUsd(c, { converterReais }) }));
  const livres = contratos.map((c) => ({ id: c.id, original: c.mes_original || c.mes, valor: valorUsd(c, { converterReais }) })).filter((c) => c.valor > 0 && c.original);
  const sugestao = new Map(contratos.map((c) => [c.id, c.mes_original || c.mes]));
  const pagar = new Map();
  for (const c of compras) if ((c.moeda || 'US$') === 'US$' && c.mes) pagar.set(c.mes, (pagar.get(c.mes) || 0) + (Number(c.valor) || 0));
  const mesesPagar = [...pagar.keys()].sort();
  const usados = new Set();
  let pagoAte = 0;
  const distancia = (a, b) => {
    const [ya, ma] = a.split('-').map(Number); const [yb, mb] = b.split('-').map(Number);
    return (ya - yb) * 12 + (ma - mb);
  };
  for (const m of mesesPagar) {
    pagoAte += pagar.get(m);
    const alvo = inicio && m < inicio ? inicio : m;
    const recebidoAte = () => livres.filter((c) => usados.has(c.id) && sugestao.get(c.id) <= alvo).reduce((t, c) => t + c.valor, 0)
      + fixosUsd.filter((f) => f.mes <= alvo).reduce((t, f) => t + f.valor, 0);
    while (recebidoAte() < pagoAte - 0.005) {
      const candidatos = livres.filter((c) => !usados.has(c.id));
      if (!candidatos.length) break;
      // o mais próximo do mês do pagamento (antes conta como distância 0: já está a tempo); empate: o de maior valor
      candidatos.sort((a, b) => Math.max(0, distancia(a.original, alvo)) - Math.max(0, distancia(b.original, alvo)) || b.valor - a.valor);
      const c = candidatos[0];
      usados.add(c.id);
      sugestao.set(c.id, c.original <= alvo ? c.original : alvo);
    }
  }
  return sugestao;
}

/** Mês em que a pluma do talhão conta no casamento: o de recebimento; sem ele, o de entrega. */
function mesRecebimentoTalhao(t) { return t.mes_recebimento || t.mes_entrega || null; }

/** Produção de pluma (@) por mês de recebimento (sem ele, de entrega), só dos talhões no cálculo e com mês. */
function producaoPorMes(talhoes) {
  const r = {};
  for (const t of talhoes) {
    const m = mesRecebimentoTalhao(t);
    if (t.incluido && m) r[m] = (r[m] || 0) + (Number(t.producao_pluma) || 0);
  }
  return r;
}

/**
 * Sugestão do mês de entrega de cada talhão (no cálculo), pelos pagamentos programados: por ordem dos meses com pluma
 * para pagar, enquanto a produção com entrega até o mês não cobre a pluma para pagar até o mês, o próximo talhão (na
 * ordem da tabela) entrega naquele mês (nunca antes de `inicio`). Os que sobram não têm data: produção livre.
 * necessidade: [{ mes, pluma }]. → Map(talhao_id → mês | null).
 */
function sugerirEntregaTalhoes(talhoes, necessidade, { inicio = null } = {}) {
  const dentro = talhoes.filter((t) => t.incluido);
  const r = new Map(dentro.map((t) => [t.talhao_id, null]));
  let precisa = 0; let tem = 0; let i = 0;
  for (const { mes, pluma } of necessidade.filter((x) => x.pluma > 0).sort((a, b) => a.mes.localeCompare(b.mes))) {
    precisa += pluma;
    const alvo = inicio && mes < inicio ? inicio : mes;
    while (tem < precisa - 0.5 && i < dentro.length) {
      r.set(dentro[i].talhao_id, alvo);
      tem += Number(dentro[i].producao_pluma) || 0;
      i += 1;
    }
  }
  return r;
}

/** Contratos da safra para o casamento: ativos com valor a receber, com o mês original e o planejado. */
/**
 * Valor do contrato no casamento: o líquido informado no portal ou, sem ele, o valor do contrato na SSCrop na proporção
 * da pluma que falta entregar (cheio, mesmo que a SSCrop tenha parcelas já baixadas); sem valor, quantidade × preço;
 * sem preço, o a receber da SSCrop.
 */
function valorDoContrato(c, liquido = null) {
  if (Number(liquido) > 0) return Number(liquido);
  const v = Number(c.valor); const vend = Number(c.vendido); const q = Number(c.a_entregar);
  // valor do contrato na SSCrop, na proporção do que falta entregar
  if (v > 0 && vend > 0 && q > 0) return arred((v * Math.min(q, vend)) / vend);
  const p = Number(c.preco);
  if (p > 0 && q > 0) return arred(p * q);
  return Number(c.a_receber_sscrop ?? c.a_receber) || 0;
}

// ------------------------------------------------------------ formação de preço (ICE Cotton No. 2, cents/lb)
/** Libras-peso numa arroba (15 kg). 1 cent/lb = 0,330693 US$/@. */
const LB_ARROBA = KG_ARROBA / 0.45359237;
/** Meses de vencimento do algodão na ICE: H mar, K mai, N jul, V out, Z dez. */
const ICE_MESES = [[3, 'H'], [5, 'K'], [7, 'N'], [10, 'V'], [12, 'Z']];
const usdArrobaDeCents = (cents) => (Number(cents) / 100) * LB_ARROBA;
const centsDeUsdArroba = (usd) => (Number(usd) * 100) / LB_ARROBA;

/** Código ICE (ex.: "Z27") → mês do vencimento ("2027-12"). */
function mesDoIce(codigo) {
  const m = /^([HKNVZ])(\d\d)$/.exec(String(codigo || ''));
  if (!m) return null;
  const mes = ICE_MESES.find(([, l]) => l === m[1])[0];
  return `20${m[2]}-${String(mes).padStart(2, '0')}`;
}

/**
 * Vencimento ICE de referência para um recebimento no mês `mes` (AAAA-MM): o primeiro vencimento depois do mês
 * (ago e set → V/out; out e nov → Z/dez; dez → H do ano seguinte).
 */
function vencimentoIce(mes) {
  if (!mes) return null;
  let ano = Number(mes.slice(0, 4)); const m = Number(mes.slice(5, 7));
  let alvo = ICE_MESES.find(([x]) => x > m);
  if (!alvo) { alvo = ICE_MESES[0]; ano += 1; }
  return `${alvo[1]}${String(ano).slice(2)}`;
}

/** Base dos contratos simulados: o vencimento de dezembro (Z) do ano do 1º recebimento (safra 26/27 → CTZ27). */
function iceBase(mes) {
  return mes ? `Z${String(mes).slice(2, 4)}` : null;
}

/** Vencimentos ICE de `inicio` a `fim` (AAAA-MM), para a curva da tela. */
function vencimentosIceEntre(inicio, fim) {
  const r = [];
  let cod = vencimentoIce(somarMes(inicio, -1));
  while (cod && mesDoIce(cod) <= fim) { r.push(cod); cod = vencimentoIce(mesDoIce(cod)); }
  if (cod && !r.length) r.push(cod);
  return r;
}

/**
 * Formação do preço de um contrato (como a planilha de programação):
 * - fixado: cents/lb do contrato (US$) ou R$/@ do contrato (R$); sem registro, o preço da SSCrop;
 * - simulado: cents do CTZ do ano do 1º recebimento (iceBase; ou o vencimento escolhido) + base (prêmio, em cents); a
 *   variação entre os meses vem do dólar;
 * - US$/@ = cents × 0,330693; R$/@ = US$/@ × dólar (do mês do 1º recebimento); bruto = @ × preço; SENAR % sobre o bruto.
 * c: { moeda_sscrop|moeda, preco, valor_bruto, a_entregar, unidade }; reg: { tipo, cents, base, ice_ref, moeda } (portal) ou null;
 * ice: Map(código → cents); mesReceb: 1º mês de recebimento; dolar: R$/US$ desse mês (ou null).
 * → null para contrato fora de @ (caroço em t etc.).
 */
function formarPreco(c, reg, { ice = new Map(), mesReceb = null, dolar = null, senarPct = 0.2 } = {}) {
  if (c.unidade !== '@') return null;
  const qtd = Number(c.a_entregar) || 0;
  const moedaSs = c.moeda_sscrop || c.moeda;
  const tipo = reg && reg.tipo === 'simulado' ? 'simulado' : 'fixado';
  const dol = Number(dolar) > 0 ? Number(dolar) : null;
  const vb = Number(c.valor_bruto) > 0 ? Number(c.valor_bruto) : valorDoContrato(c); // valor da SSCrop do que falta entregar
  let moeda; let cents = null; let usdArroba = null; let brlArroba = null; let iceRef = null; let iceCents = null; let base = null;
  if (tipo === 'simulado') {
    moeda = 'US$';
    iceRef = (reg && reg.ice_ref) || iceBase(mesReceb);
    iceCents = ice.has(iceRef) ? Number(ice.get(iceRef)) : null;
    base = reg && reg.base != null ? Number(reg.base) : 0;
    cents = iceCents == null ? null : iceCents + base;
    usdArroba = cents == null ? null : usdArrobaDeCents(cents);
    brlArroba = usdArroba != null && dol ? usdArroba * dol : null;
  } else if ((reg && reg.moeda ? reg.moeda : moedaSs) === 'R$') {
    moeda = 'R$';
    // em R$, "cents" guarda o R$/@; sem registro, o valor da SSCrop ÷ quantidade
    brlArroba = reg && reg.cents != null ? Number(reg.cents) : vb > 0 && qtd > 0 ? vb / qtd : Number(c.preco) || null;
    usdArroba = brlArroba != null && dol ? brlArroba / dol : null;
    cents = usdArroba != null ? centsDeUsdArroba(usdArroba) : null;
  } else {
    moeda = 'US$';
    // sem registro: o valor da SSCrop ÷ quantidade (o preço "redondo" do contrato)
    const usdSs = vb > 0 && qtd > 0 ? vb / qtd : Number(c.preco) || null;
    cents = reg && reg.cents != null ? Number(reg.cents) : usdSs ? centsDeUsdArroba(usdSs) : null;
    usdArroba = reg && reg.cents != null ? usdArrobaDeCents(cents) : usdSs;
    brlArroba = usdArroba != null && dol ? usdArroba * dol : null;
  }
  const fator = 1 - (Number(senarPct) || 0) / 100;
  const brutoUsd = moeda === 'US$' && usdArroba != null ? qtd * usdArroba : null;
  const brutoBrl = moeda === 'R$' && brlArroba != null ? qtd * brlArroba : null;
  return {
    tipo, moeda, definido: Boolean(reg), ice_ref: iceRef, ice_mes: iceRef ? mesDoIce(iceRef) : null, ice_cents: iceCents, base,
    cents: cents == null ? null : arred(cents, 2), usd_arroba: usdArroba == null ? null : arred(usdArroba, 4),
    brl_arroba: brlArroba == null ? null : arred(brlArroba, 2), dolar: dol, qtd,
    bruto_usd: brutoUsd == null ? null : arred(brutoUsd), senar_usd: brutoUsd == null ? null : arred(brutoUsd * (1 - fator)),
    liquido_usd: brutoUsd == null ? null : arred(brutoUsd * fator),
    bruto_brl: brutoBrl == null ? null : arred(brutoBrl), senar_brl: brutoBrl == null ? null : arred(brutoBrl * (1 - fator)),
    liquido_brl: brutoBrl == null ? null : arred(brutoBrl * fator),
    // líquido de SENAR (na moeda da formação; informativo: o casamento usa o bruto)
    liquido: moeda === 'US$' ? (brutoUsd == null ? null : arred(brutoUsd * fator)) : (brutoBrl == null ? null : arred(brutoBrl * fator)),
  };
}

/**
 * Valor e moeda do contrato no casamento: a formação de preço registrada no portal (quando calcula: simulado precisa
 * do cents do vencimento ICE) > o valor líquido informado na janela de divisão > o valor da SSCrop.
 * c: contrato do casamento (com moeda_sscrop, valor_bruto); reg: formação; vp: { valor, moeda } informado.
 */
function valorNoCasamento(c, { reg = null, vp = null, ice = new Map(), senarPct = 0.2, mesReceb = null } = {}) {
  if (reg) {
    const f = formarPreco(c, reg, { ice, mesReceb, senarPct });
    // o casamento usa o valor do contrato sem descontar o SENAR (o bruto da formação)
    const bruto = f ? (f.moeda === 'US$' ? f.bruto_usd : f.bruto_brl) : null;
    if (bruto != null) return { a_receber: bruto, moeda: f.moeda, fonte_valor: 'formacao' };
  }
  if (vp && Number(vp.valor) > 0) return { a_receber: Number(vp.valor), moeda: vp.moeda || c.moeda_sscrop || c.moeda, fonte_valor: 'informado' };
  return { a_receber: valorDoContrato({ ...c, a_receber: c.a_receber_sscrop ?? c.a_receber }), moeda: c.moeda_sscrop || c.moeda, fonte_valor: 'sscrop' };
}

/**
 * Limita as cessões ao valor do contrato, na ordem das linhas: o que passa vai para `saldo` (por cessionário), para
 * ceder em outro contrato. Linhas sem valor ficam como estão.
 */
function limitarCessao(linhas, total) {
  let resta = Math.max(0, Number(total) || 0);
  const cabem = []; const saldo = [];
  for (const l of linhas) {
    if (!(l.valor > 0) || !(total > 0)) { cabem.push(l); continue; }
    const cabe = Math.min(l.valor, resta);
    resta -= cabe;
    if (cabe > 0.005) cabem.push({ ...l, valor: Math.round(cabe * 100) / 100 });
    if (l.valor - cabe > 0.005) saldo.push({ ...l, valor: Math.round((l.valor - cabe) * 100) / 100 });
  }
  return { cabem, saldo };
}

/**
 * Fixação em R$ de parte do contrato em US$: { quantidade, cambio } → { quantidade, cambio, fracao } (fração da
 * quantidade a entregar, até 1). Contrato em R$ ou sem fixação: null.
 */
function fixacaoBrl(c, reg) {
  if (!reg || c.moeda !== 'US$') return null; // moeda que vale no portal (a da SSCrop pode ser outra)
  const q = Number(reg.quantidade) || 0; const total = Number(c.a_entregar) || 0;
  if (!(q > 0) || !(total > 0) || !(Number(reg.cambio) > 0)) return null;
  return { quantidade: q, cambio: Number(reg.cambio), fracao: Math.min(1, q / total) };
}

function contratosDoCasamento(contratos, planejamento = new Map(), distribuicao = new Map(), valores = new Map(), { precos = new Map(), ice = new Map(), senarPct = 0.2, cessoes = new Map(), prazos = new Map(), fixacoes = new Map() } = {}) {
  return contratos.filter((c) => !c.finalizado && (Number(c.a_receber) > 0 || Number(c.a_entregar) > 0)).map((c) => {
    const original = mesOriginal(c);
    const vp = valores.get(Number(c.id)) || null; // { valor, moeda } informado no portal
    const movido = planejamento.get(Number(c.id)) || null;
    return { id: Number(c.id), documento: c.documento, cliente: c.cliente, corretora: c.corretora || null, produto: c.produto,
      moeda: (vp && vp.moeda) || c.moeda, moeda_sscrop: c.moeda,
      unidade: c.unidade, vendido: c.vendido, a_entregar: c.a_entregar, preco: c.preco, valor: c.valor,
      // a receber no casamento = valor do contrato (líquido do portal ou quantidade × preço); o da SSCrop fica ao lado
      a_receber: valorDoContrato(c, vp && vp.valor), a_receber_sscrop: c.a_receber,
      valor_bruto: valorDoContrato(c), valor_liquido: (vp && vp.valor) || null, moeda_portal: (vp && vp.moeda) || null,
      baixado: c.baixado, cotacao: c.cotacao || null, mes_original: original, mes: movido || original, movido: Boolean(movido && movido !== original),
      // meses das parcelas do contrato (o acertado em contrato), para propor a divisão da entrega
      meses_contrato: [...new Set((c.lista_parcelas || []).map((p) => mesDe(p.data)).filter(Boolean))].sort(),
      partes: distribuicao.get(Number(c.id)) || null,
      cessao: cessoes.get(Number(c.id)) || null, // cessão de crédito: recebimento já comprometido
      prazo: prazos.get(Number(c.id)) || null }; // { de, ate, pagamento } // cessão de crédito: recebimento já comprometido
  }).map((c) => ({ ...c, ...valorNoCasamento(c, { reg: precos.get(c.id) || null, vp: valores.get(c.id) || null, ice, senarPct,
    mesReceb: c.partes && c.partes.length ? c.partes[0].mes : c.mes }), preco_portal: precos.get(c.id) || null }))
    .map((c) => ({ ...c, fixacao_brl: fixacaoBrl(c, fixacoes.get(c.id)) })).sort((a, b) => String(a.mes).localeCompare(String(b.mes)) || (Number(b.a_receber) || 0) - (Number(a.a_receber) || 0));
}

module.exports = {
  fixacaoBrl, limitarCessao, iceBase, formarPreco, valorNoCasamento, vencimentoIce, vencimentosIceEntre, mesDoIce, usdArrobaDeCents, centsDeUsdArroba, LB_ARROBA, montarVolume, montarCasamento, dolarPorMes, valorDoContrato, sugerirMeses, partesDosContratos, precoMedioUsd, producaoPorMes, mesRecebimentoTalhao, sugerirEntregaTalhoes, contratosDoCasamento, mesOriginal, somarMes, mesesEntre, PADRAO, KG_ARROBA };
