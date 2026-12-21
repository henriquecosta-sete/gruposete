'use strict';
// Tela Contratos › Cotação do dólar: leitura das três fontes (sem rede: respostas montadas aqui).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cotacaoDolarAoVivo, lerFuturos, lerPtax, lerComercial, URL_B3, URL_COMERCIAL } = require('../server/cambio');

const B3 = {
  Msg: { dtTm: '2026-12-21 11:17:37' },
  Scty: [
    { mkt: { cd: 'FUT' }, symb: 'DOLG27', asset: { AsstSummry: { mtrtyCode: '2027-02-01', traddCtrctsQty: 2080, opnCtrcts: 15675 } },
      SctyQtn: { prvsDayAdjstmntPric: 5701.03, curPrc: 5711, minPric: 5709, maxPric: 5725 }, buyOffer: { price: 5708 }, sellOffer: { price: 5711.5 } },
    { mkt: { cd: 'FUT' }, symb: 'DOLF27', asset: { AsstSummry: { mtrtyCode: '2027-01-04' } }, SctyQtn: { prvsDayAdjstmntPric: 5666.417 } },
    { mkt: { cd: 'FUT' }, symb: 'DOLZ26', asset: { AsstSummry: { mtrtyCode: '2026-12-01' } }, SctyQtn: { prvsDayAdjstmntPric: 5500 } },
    { mkt: { cd: 'OPTEXER' }, symb: 'DOLF27C005700', asset: { AsstSummry: { mtrtyCode: '2027-01-04' } }, SctyQtn: { prvsDayAdjstmntPric: 50 } },
  ],
};

test('dólar futuro: R$ por US$ 1, do vencimento mais próximo, sem vencidos nem opções', () => {
  const f = lerFuturos(B3, '2026-12-21');
  assert.equal(f.hora, '2026-12-21 11:17:37');
  assert.deepEqual(f.vencimentos.map((v) => v.simbolo), ['DOLF27', 'DOLG27']);
  const [jan, fev] = f.vencimentos;
  assert.equal(jan.ultimo, null);
  assert.equal(jan.ajuste_anterior, 5.666417);
  assert.equal(jan.variacao_pct, null);
  assert.equal(fev.ultimo, 5.711);
  assert.equal(fev.variacao_pct, 0.17);
  assert.equal(fev.compra, 5.708);
  assert.equal(fev.contratos, 2080);
  assert.equal(fev.bruto.ultimo, 5711);
  assert.equal(fev.bruto.ajuste_anterior, 5701.03);
  assert.equal(fev.original.symb, 'DOLG27');
  assert.throws(() => lerFuturos({ Scty: [] }, '2026-12-21'), /dólar futuro/);
});

test('PTAX: do mais recente ao mais antigo, com variação sobre o dia anterior', () => {
  const p = lerPtax({ value: [
    { cotacaoCompra: 5.725, cotacaoVenda: 5.7256, dataHoraCotacao: '2026-12-17 13:10:25.4' },
    { cotacaoCompra: 5.6801, cotacaoVenda: 5.6807, dataHoraCotacao: '2026-12-18 13:04:25.4' },
  ] });
  assert.deepEqual(p.map((d) => d.dia), ['2026-12-18', '2026-12-17']);
  assert.equal(p[0].hora, '13:04');
  assert.equal(p[0].variacao_pct, -0.78);
  assert.equal(p[1].variacao_pct, null);
});

test('dólar comercial: textos da AwesomeAPI viram números', () => {
  const c = lerComercial({ USDBRL: { bid: '5.6686', ask: '5.6706', high: '5.6906', low: '5.6633', varBid: '-0.0093', pctChange: '-0.16379', create_date: '2026-12-21 11:11:32' } });
  assert.equal(c.venda, 5.6706);
  assert.equal(c.variacao_pct, -0.16379);
  assert.throws(() => lerComercial({}), /comercial/);
});

test('uma fonte fora do ar não derruba as outras', async () => {
  const fetch = async (url) => {
    if (url === URL_COMERCIAL) return { ok: false, status: 429 };
    if (url === URL_B3) return { ok: true, json: async () => B3 };
    return { ok: true, json: async () => ({ value: [{ cotacaoCompra: 5.68, cotacaoVenda: 5.681, dataHoraCotacao: '2026-12-18 13:04:25' }] }) };
  };
  const r = await cotacaoDolarAoVivo({ fetch, agora: new Date('2026-12-21T14:00:00Z') });
  assert.equal(r.hoje, '2026-12-21');
  assert.match(r.comercial.erro, /429/);
  assert.equal(r.futuro.vencimentos.length, 2);
  assert.equal(r.ptax[0].venda, 5.681);
});
