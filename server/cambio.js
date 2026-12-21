'use strict';
/**
 * Dólar para converter os contratos em US$ para reais.
 *
 * - Dólar futuro: preço de ajuste de cada vencimento do DOL (B3), da rota pública que o site da B3 usa
 *   (cotacao.b3.com.br). A B3 cota em R$ por US$ 1.000; aqui fica em R$ por US$ 1.
 * - PTAX: cotação de venda do Banco Central (olinda.bcb.gov.br), a mais recente dos últimos 10 dias.
 *
 * Qual cotação vale para cada pagamento (escolherCotacao):
 * - pagamento já vencido ou de hoje → PTAX;
 * - pagamento futuro → o primeiro vencimento do dólar futuro na data do pagamento ou depois dela
 *   (ex.: parcela de 26/02/2027 → DOLH27, que vence em 01/03/2027);
 * - pagamento além do último vencimento negociado → o último.
 */

const URL_B3 = 'https://cotacao.b3.com.br/mds/api/v1/DerivativeQuotation/DOL';
const URL_PTAX = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)';

const mdy = (d) => `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`;

async function lerJson(fetchFn, url) {
  const resp = await fetchFn(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(30000) });
  if (!resp.ok) throw new Error(`${new URL(url).host} respondeu ${resp.status}`);
  return resp.json();
}

/** Linhas para sscrop_dolar: { codigo, tipo: 'futuro'|'ptax', vencimento, valor, referencia }. */
async function buscarDolar({ fetch: fetchFn = globalThis.fetch, agora = new Date() } = {}) {
  const linhas = [];

  const b3 = await lerJson(fetchFn, URL_B3);
  const consultado = String(b3?.Msg?.dtTm || '').slice(0, 10) || agora.toISOString().slice(0, 10);
  for (const s of b3?.Scty || []) {
    const ajuste = Number(s?.SctyQtn?.prvsDayAdjstmntPric);
    const venc = s?.asset?.AsstSummry?.mtrtyCode;
    if (s?.mkt?.cd !== 'FUT' || !/^DOL[FGHJKMNQUVXZ]\d\d$/.test(String(s.symb)) || !(ajuste > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(venc))) continue;
    linhas.push({ codigo: s.symb, tipo: 'futuro', vencimento: venc, valor: (ajuste / 1000).toFixed(6), referencia: consultado });
  }
  if (!linhas.length) throw new Error('a B3 não devolveu cotações do dólar futuro');

  const inicio = new Date(agora);
  inicio.setDate(inicio.getDate() - 10);
  const url = `${URL_PTAX}?@dataInicial='${mdy(inicio)}'&@dataFinalCotacao='${mdy(agora)}'&$format=json&$orderby=dataHoraCotacao%20desc&$top=1`;
  const ptax = (await lerJson(fetchFn, url))?.value?.[0];
  if (ptax && Number(ptax.cotacaoVenda) > 0) {
    const dia = String(ptax.dataHoraCotacao).slice(0, 10);
    linhas.push({ codigo: 'PTAX', tipo: 'ptax', vencimento: dia, valor: String(ptax.cotacaoVenda), referencia: dia });
  }
  return linhas;
}

/** Cotação para um pagamento em `data` (AAAA-MM-DD). `cotacoes`: linhas de sscrop_dolar. */
function escolherCotacao(cotacoes, data, hoje) {
  const ptax = cotacoes.find((c) => c.tipo === 'ptax');
  const futuros = cotacoes.filter((c) => c.tipo === 'futuro').sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)));
  const escolhida = !data || data <= hoje
    ? ptax || futuros[0]
    : futuros.find((f) => f.vencimento >= data) || futuros[futuros.length - 1] || ptax;
  if (!escolhida) return null;
  return { codigo: escolhida.codigo, tipo: escolhida.tipo, valor: Number(escolhida.valor), vencimento: escolhida.vencimento, referencia: escolhida.referencia };
}

/* ---------- Tela "Cotação do dólar" (Contratos › aba Cotação do dólar): leitura ao vivo, sem gravar nada ---------- */

// Dólar comercial (compra/venda do momento, com máxima, mínima e variação do dia): AwesomeAPI, pública e sem chave.
// Ela limita as consultas por endereço (429), e a Vercel divide endereço com outros sites: na falha, o Yahoo Finance
// (preço único, sem compra/venda separadas).
const URL_COMERCIAL = 'https://economia.awesomeapi.com.br/json/last/USD-BRL';
const URL_COMERCIAL_RESERVA = 'https://query1.finance.yahoo.com/v8/finance/chart/BRL=X?interval=1d&range=1d';

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const milhar = (v) => (num(v) == null || !(Number(v) > 0) ? null : Number((Number(v) / 1000).toFixed(6)));
const pct = (a, b) => (a != null && b ? Number(((a / b - 1) * 100).toFixed(2)) : null);

/** { compra, venda, maxima, minima, variacao, variacao_pct, hora } da AwesomeAPI (USDBRL). */
function lerComercial(json) {
  const d = json?.USDBRL;
  if (!d || !(num(d.bid) > 0)) throw new Error('a cotação do dólar comercial veio vazia');
  return {
    compra: num(d.bid), venda: num(d.ask), maxima: num(d.high), minima: num(d.low),
    variacao: num(d.varBid), variacao_pct: num(d.pctChange), hora: String(d.create_date || '') || null, fonte: 'AwesomeAPI',
  };
}

/** Mesmo formato, do Yahoo Finance (BRL=X): um preço só (vai em venda), hora em Brasília. */
function lerComercialReserva(json) {
  const m = json?.chart?.result?.[0]?.meta;
  if (!m || !(num(m.regularMarketPrice) > 0)) throw new Error('a cotação do dólar comercial (reserva) veio vazia');
  const t = num(m.regularMarketTime);
  const hora = t ? new Date(t * 1000 - 3 * 3600e3).toISOString().slice(0, 19).replace('T', ' ') : null;
  return {
    compra: null, venda: num(m.regularMarketPrice), maxima: num(m.regularMarketDayHigh), minima: num(m.regularMarketDayLow),
    variacao: num(m.fulldayChange ?? m.regularMarketChange), variacao_pct: num(m.fulldayChangePercent ?? m.regularMarketChangePercent), hora, fonte: 'Yahoo Finance',
  };
}

// depois de um 429 da AwesomeAPI, 10 minutos direto na reserva (insistir só prolonga o bloqueio)
let awesomeBloqueadaAte = 0;
async function lerDolarComercial(fetchFn, agora) {
  const principal = () => lerJson(fetchFn, URL_COMERCIAL).then(lerComercial);
  const reserva = () => lerJson(fetchFn, URL_COMERCIAL_RESERVA).then(lerComercialReserva);
  if (agora.getTime() < awesomeBloqueadaAte) {
    try { return await reserva(); } catch { return principal(); }
  }
  try {
    return await principal();
  } catch (e) {
    if (/ 429$/.test(e.message)) awesomeBloqueadaAte = agora.getTime() + 10 * 60e3;
    try { return await reserva(); } catch (e2) { throw new Error(`${e.message}; reserva: ${e2.message}`); }
  }
}

/**
 * Vencimentos do DOL na B3 (R$ por US$ 1), do mais próximo ao mais distante; vencimento já passado fica de fora.
 * ultimo: último negócio do dia (null sem negócio); ajuste_anterior: preço de ajuste do pregão anterior (o que a
 * sincronização grava para os contratos); variacao_pct: último × ajuste anterior. bruto: os preços como a B3 manda
 * (R$ por US$ 1.000); original: o registro da B3 sem mexer.
 */
function lerFuturos(json, hoje) {
  const lista = [];
  for (const s of json?.Scty || []) {
    const q = s?.SctyQtn || {};
    const r = s?.asset?.AsstSummry || {};
    const venc = String(r.mtrtyCode || '');
    if (s?.mkt?.cd !== 'FUT' || !/^DOL[FGHJKMNQUVXZ]\d\d$/.test(String(s.symb)) || !/^\d{4}-\d{2}-\d{2}$/.test(venc)) continue;
    if (hoje && venc < hoje) continue;
    const ultimo = milhar(q.curPrc);
    const ajuste = milhar(q.prvsDayAdjstmntPric);
    lista.push({
      simbolo: s.symb, vencimento: venc, ultimo, ajuste_anterior: ajuste, variacao_pct: pct(ultimo, ajuste),
      compra: milhar(s?.buyOffer?.price), venda: milhar(s?.sellOffer?.price),
      abertura: milhar(q.opngPric), minima: milhar(q.minPric), maxima: milhar(q.maxPric),
      contratos: num(r.traddCtrctsQty), em_aberto: num(r.opnCtrcts),
      // como a B3 manda (pontos = R$ por US$ 1.000), para o quadro "Dólar BMF"
      bruto: {
        ultimo: num(q.curPrc), ajuste_anterior: num(q.prvsDayAdjstmntPric), abertura: num(q.opngPric), minima: num(q.minPric),
        maxima: num(q.maxPric), media: num(q.avrgPric), compra: num(s?.buyOffer?.price), venda: num(s?.sellOffer?.price),
        limite_inferior: num(q.bottomLmtPric), limite_superior: num(q.topLmtPric),
      },
      original: s,
    });
  }
  if (!lista.length) throw new Error('a B3 não devolveu cotações do dólar futuro');
  return { hora: String(json?.Msg?.dtTm || '') || null, vencimentos: lista.sort((a, b) => a.vencimento.localeCompare(b.vencimento)) };
}

/** Fechamentos da PTAX, do mais recente ao mais antigo, com a variação da venda sobre o dia anterior. */
function lerPtax(json) {
  const dias = (json?.value || [])
    .filter((v) => num(v.cotacaoVenda) > 0)
    .map((v) => ({ dia: String(v.dataHoraCotacao).slice(0, 10), hora: String(v.dataHoraCotacao).slice(11, 16), compra: num(v.cotacaoCompra), venda: num(v.cotacaoVenda) }))
    .sort((a, b) => b.dia.localeCompare(a.dia));
  if (!dias.length) throw new Error('o Banco Central não devolveu a PTAX dos últimos dias');
  return dias.map((d, i) => ({ ...d, variacao_pct: pct(d.venda, dias[i + 1]?.venda) }));
}

/** As três fontes ao mesmo tempo; a que falhar volta com { erro } e as outras aparecem normalmente. */
async function cotacaoDolarAoVivo({ fetch: fetchFn = globalThis.fetch, agora = new Date() } = {}) {
  const hoje = new Date(agora.getTime() - 3 * 3600e3).toISOString().slice(0, 10); // Brasília (UTC−3)
  const inicio = new Date(agora);
  inicio.setDate(inicio.getDate() - 15);
  const urlPtax = `${URL_PTAX}?@dataInicial='${mdy(inicio)}'&@dataFinalCotacao='${mdy(agora)}'&$format=json`;
  const [comercial, futuro, ptax] = await Promise.allSettled([
    lerDolarComercial(fetchFn, agora),
    lerJson(fetchFn, URL_B3).then((j) => lerFuturos(j, hoje)),
    lerJson(fetchFn, urlPtax).then(lerPtax),
  ]);
  const ou = (r) => (r.status === 'fulfilled' ? r.value : { erro: r.reason?.message || 'falha ao consultar' });
  return { consultado_em: agora.toISOString(), hoje, comercial: ou(comercial), futuro: ou(futuro), ptax: ou(ptax) };
}

module.exports = { buscarDolar, escolherCotacao, cotacaoDolarAoVivo, lerComercial, lerComercialReserva, lerFuturos, lerPtax, URL_B3, URL_PTAX, URL_COMERCIAL, URL_COMERCIAL_RESERVA,
  _zerarBloqueio: () => { awesomeBloqueadaAte = 0; } };
