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

module.exports = { buscarDolar, escolherCotacao, URL_B3, URL_PTAX };
