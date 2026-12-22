'use strict';
// Simulação da colheita de grãos: cenários pequenos, com conta de cabeça.

const test = require('node:test');
const assert = require('node:assert/strict');
const { simularGraos, validarConfig, prazoContrato, completarConfig, naSimulacao } = require('../server/colheita-graos');

const perto = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

// 1 colhedora × 100 ha/dia × 100% = 100 ha/dia; 50 sc/ha → 5.000 sc/dia
const base = (extra = {}) => ({
  colheita: { inicio: '2027-01-04', ciclo: 0, colhedoras: 1, ha_dia: 100, eficiencia: 100, produtividade: 50 },
  transporte: { caminhoes: 10, sc_viagem: 500, viagens_armazem: 2, viagens_cliente: 1, eficiencia: 100 },
  armazens: [{ id: 'a', nome: 'A', capacidade: 10000, recepcao: 100000 }],
  armazem_limite: 100,
  antecedencia: 0,
  ...extra,
});

test('sem contrato: tudo vai ao armazém e a colheita anda no ritmo das colhedoras', () => {
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 200, plantio_sscrop: '2026-09-01' }], config: base() });
  assert.equal(r.resumo.fim_colheita, '2027-01-05');
  perto(r.resumo.colhido, 10000);
  perto(r.resumo.ao_armazem, 10000);
  assert.equal(r.dias[0].gargalo, 'colheita');
});

test('armazém cheio e sem contrato: colheita para, sobra "sem destino"', () => {
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 300, plantio_sscrop: '2026-09-01' }], config: base() });
  perto(r.resumo.colhido, 10000);
  perto(r.resumo.sem_destino, 5000);
  assert.equal(r.dias[r.dias.length - 1].gargalo, 'armazem');
});

test('acima do limite do armazém a colheita vai direto ao contrato de prazo mais próximo', () => {
  const contratos = [
    { id: 1, documento: 'C1', a_entregar: 3000, preco: 100, moeda: 'R$', vencimento: '2027-02-28' },
    { id: 2, documento: 'C2', a_entregar: 3000, preco: 100, moeda: 'R$', vencimento: '2027-01-31' },
  ];
  // limite 20% de 10.000 = 2.000 no armazém; os outros 3.000 do dia 1 vão direto ao C2 (prazo mais próximo)
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 100, plantio_sscrop: '2026-09-01' }], contratos, config: base({ armazem_limite: 20 }) });
  const d1 = r.dias[0];
  perto(d1.ao_armazem, 2000);
  perto(d1.direto, 3000);
  const c2 = r.contratos.find((k) => k.id === 2);
  perto(c2.direto, 3000);
  assert.equal(c2.status, 'no prazo');
  // caminhão que sobra leva do armazém ao C1: 10 caminhões − 2.000/1.000 − 3.000/500 = 2 → 1.000 sc no dia 1
  perto(d1.expedido, 1000);
});

test('falta caminhão: colheita limitada pelo transporte', () => {
  const cfg = base({ transporte: { caminhoes: 2, sc_viagem: 500, viagens_armazem: 2, viagens_cliente: 1, eficiencia: 100 } });
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 100, plantio_sscrop: '2026-09-01' }], config: cfg });
  perto(r.dias[0].colhido, 2000); // 2 caminhões × 2 viagens × 500
  assert.equal(r.dias[0].gargalo, 'transporte');
});

test('recebimento: total só quando termina; parcial pelo entregue em cada dia, mais o prazo', () => {
  const contratos = [
    { id: 1, documento: 'T', a_entregar: 7000, preco: 120, moeda: 'R$', vencimento: '2027-03-01' },
    { id: 2, documento: 'P', a_entregar: 7000, preco: 25, moeda: 'US$', vencimento: '2027-03-02' },
  ];
  const cfg = base({ armazens: [], contratos: { 2: { regra: 'parcial', prazo: 5 } }, recebimento: { regra: 'total', prazo: 3 } });
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 300, plantio_sscrop: '2026-09-01' }], contratos, config: cfg });
  const t = r.contratos.find((k) => k.id === 1);
  assert.equal(t.recebimentos.length, 1);
  assert.equal(t.recebimentos[0].data, '2027-01-08'); // 5.000 sc em 04/01 e 2.000 em 05/01: conclusão 05/01 + 3 dias
  const p = r.contratos.find((k) => k.id === 2);
  assert.ok(p.recebimentos.length >= 2);
  perto(p.recebimentos.reduce((s, x) => s + x.sc, 0), 7000);
  perto(p.a_receber, 7000 * 25);
  assert.ok(r.recebimentos_mes['2027-01']['US$'] > 0);
});

test('contrato perto do prazo passa na frente da colheita', () => {
  const contratos = [{ id: 1, documento: 'U', a_entregar: 4000, preco: 100, moeda: 'R$', vencimento: '2027-01-06' }];
  const cfg = base({ antecedencia: 5, armazens: [{ id: 'a', nome: 'A', capacidade: 100000, recepcao: 100000, estoque: 4000 }],
    transporte: { caminhoes: 4, sc_viagem: 500, viagens_armazem: 2, viagens_cliente: 1, eficiencia: 100 } });
  const r = simularGraos({ talhoes: [{ talhao_id: 1, talhao: 'T1', area: 100, plantio_sscrop: '2026-09-01' }], contratos, config: cfg });
  // 4 caminhões ao cliente = 2.000 sc/dia do armazém antes de colher; nada sobra para a colheita nesses dias
  perto(r.dias[0].urgente, 2000);
  perto(r.dias[0].colhido, 0);
  assert.equal(r.contratos[0].conclusao, '2027-01-05');
  assert.equal(r.contratos[0].status, 'no prazo');
});

test('prazo de entrega: o do portal; sem ele, o vencimento da SSCrop', () => {
  const cfg = completarConfig({ contratos: { 7: { entrega_ate: '2027-04-10' } } });
  assert.deepEqual(prazoContrato({ id: 7, vencimento: '2027-03-30' }, cfg), { data: '2027-04-10', origem: 'portal' });
  assert.deepEqual(prazoContrato({ id: 8, vencimento: '2027-03-30' }, cfg), { data: '2027-03-30', origem: 'sscrop' });
});

test('validarConfig recusa números fora da faixa e aceita a configuração padrão', () => {
  assert.ok(validarConfig(base()).config);
  assert.match(validarConfig({ colheita: { eficiencia: 150 } }).erro, /Eficiência/);
  assert.match(validarConfig({ pivos: { 1: { colheita: '04/01/2027' } } }).erro, /data inválida/);
});

test('só entram os talhões plantados (plantio da SSCrop ou plantio/colheita lançados no portal)', () => {
  const talhoes = [{ talhao_id: 1, talhao: 'T1', area: 100, plantio_sscrop: '2026-09-01' }, { talhao_id: 2, talhao: 'T2', area: 100 }, { talhao_id: 3, talhao: 'T3', area: 100 }];
  const cfg = base();
  cfg.pivos = { 3: { colheita: '2027-01-10' } };
  assert.deepEqual(talhoes.map((t) => naSimulacao(t, cfg)), [true, false, true]);
  const r = simularGraos({ talhoes, config: cfg });
  assert.deepEqual(r.talhoes.map((t) => t.talhao).sort(), ['T1', 'T3']);
  assert.deepEqual(r.sem_data, []);
});

test('ciclo por variedade: a variedade com ciclo próprio usa o dela; as outras, o geral', () => {
  const cfg = completarConfig({ colheita: { ciclo: 120 }, ciclos: { 'BMX OLIMPO': 115 } });
  const { datasTalhao } = require('../server/colheita-graos');
  assert.deepEqual(datasTalhao({ talhao_id: 1, plantio_sscrop: '2026-09-27', variedades: ['BMX OLIMPO'] }, cfg),
    { plantio: '2026-09-27', plantio_origem: 'sscrop', colheita: '2027-01-20', colheita_origem: 'ciclo_variedade', ciclo: 115 });
  assert.equal(datasTalhao({ talhao_id: 2, plantio_sscrop: '2026-09-27', variedades: ['CZ 47B91'] }, cfg).colheita, '2027-01-25');
  assert.deepEqual(validarConfig({ ciclos: { 'BMX OLIMPO': 115, 'CZ 47B91': '' } }).config.ciclos, { 'BMX OLIMPO': 115 });
  assert.match(validarConfig({ ciclos: { X: 900 } }).erro, /Ciclo da variedade X/);
});
