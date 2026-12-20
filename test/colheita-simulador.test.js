'use strict';
// Simulador de planejamento operacional da colheita do algodão (server/colheita-simulador.js)

const test = require('node:test');
const assert = require('node:assert/strict');
const { simularColheita, plumaAte, validarConfig, capacidades } = require('../server/colheita-simulador');

// 100 Rolinhos de 2.200 kg por dia: 10 ha/dia × 22.000 kg/ha (50 ha = 500 Rolinhos, 5 dias de colheita)
const talhao = (id, area, rolinhosHa = 10) => ({ talhao_id: id, talhao: `T${id}`, area, producao_caroco: (area * rolinhosHa * 2200) / 15 });
const base = (extra = {}) => ({
  colheita: { inicio: '2027-07-01', colhedoras: 1, ha_dia: 10, eficiencia: 100 },
  transporte: { caminhoes: 7, viagens_dia: 1, rolinhos_viagem: 10, eficiencia: 100 },
  algodoeiras: [{ id: 'a', nome: 'Algodoeira A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 100 }],
  ...extra,
});
const perto = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('simulador: colhe 100/dia, transporta 70/dia → a lavoura acumula 30 por dia e o gargalo é o transporte', () => {
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base() });
  assert.equal(sim.ok, true);
  const lav = sim.dias.slice(0, 5).map((d) => Math.round(d.lavoura));
  assert.deepEqual(lav, [30, 60, 90, 120, 150]);
  assert.deepEqual(sim.dias.slice(0, 5).map((d) => Math.round(d.colhidos)), [100, 100, 100, 100, 100]);
  assert.ok(sim.dias.slice(0, 5).every((d) => d.transportados === 70 && d.gargalos.includes('transporte')));
  // depois da colheita, a lavoura esvazia 70 por dia: 150 → 80 → 10 → 0
  assert.deepEqual(sim.dias.slice(5).map((d) => Math.round(d.lavoura)), [80, 10, 0]);
  assert.equal(sim.resumo.fim_colheita, '2027-07-05');
  assert.equal(sim.resumo.fim_transporte, '2027-07-08');
  assert.equal(sim.resumo.gargalo_principal, 'transporte');
  perto(sim.resumo.pico_lavoura, 150);
  // massa conservada: 500 Rolinhos × 2,2 t = 1.100 t de caroço → 440 t de pluma
  perto(sim.resumo.beneficiado_t, 1100, 1e-3);
  perto(sim.resumo.pluma_t, 440, 1e-3);
  assert.equal(sim.terminou, true);
});

test('simulador: algodoeira lenta forma fila no pátio (gargalo beneficiamento) e a pluma só sai no ritmo dela', () => {
  const cfg = base({ transporte: { caminhoes: 20, viagens_dia: 1, rolinhos_viagem: 10, eficiencia: 100 },
    algodoeiras: [{ id: 'a', nome: 'A', capacidade_t: 110, eficiencia: 100, inicio: '2027-07-01', participacao: 100 }] }); // 50 Rolinhos/dia
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  assert.ok(sim.dias[0].gargalos.includes('beneficiamento'));
  perto(sim.dias[0].algodoeiras.a.patio, 50);
  perto(sim.dias[4].algodoeiras.a.patio, 250);
  assert.equal(sim.dias.length, 10); // 1.100 t ÷ 110 t/dia
  assert.equal(sim.resumo.gargalo_principal, 'beneficiamento');
  perto(plumaAte(sim, '2027-07-02'), 2 * 110000 * 0.4);
  assert.equal(plumaAte(sim, '2027-06-30'), 0);
});

test('simulador: algodoeira que só abre depois segura o Rolinho na lavoura (gargalo recebimento); eficiência reduz a capacidade', () => {
  const cfg = base({ algodoeiras: [{ id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 50, inicio: '2027-07-03', participacao: 100 }] });
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  assert.equal(sim.dias[0].transportados, 0);
  assert.ok(sim.dias[0].gargalos.includes('recebimento'));
  perto(sim.dias[1].lavoura, 200);
  assert.equal(sim.dias[2].transportados, 70);
  perto(sim.algodoeiras[0].capacidade_efetiva_t, 500);
  assert.equal(sim.algodoeiras[0].primeiro_recebimento, '2027-07-03');
});

test('simulador: duas algodoeiras repartem pela participação, cada Rolinho em uma só, e o consolidado fecha com a soma', () => {
  const cfg = base({ algodoeiras: [
    { id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 70 },
    { id: 'b', nome: 'B', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 30 },
  ] });
  const sim = simularColheita({ talhoes: [talhao(1, 30), talhao(2, 20, 8)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  const [a, b] = sim.algodoeiras;
  perto(a.rolinhos + b.rolinhos, sim.resumo.rolinhos, 1e-6);
  perto(a.rolinhos / (a.rolinhos + b.rolinhos), 0.7, 0.01);
  for (const d of sim.dias) perto(d.algodoeiras.a.recebidos + d.algodoeiras.b.recebidos, d.transportados);
  perto(a.pluma_t + b.pluma_t, sim.resumo.pluma_t, 1e-6);
  // talhões na ordem: T1 (30 ha) nos 3 primeiros dias, T2 depois
  assert.equal(sim.talhoes[0].fim, '2027-07-03');
  assert.equal(sim.talhoes[1].inicio, '2027-07-04');
  // 30 ha × 10 + 20 ha × 8 = 460 Rolinhos
  perto(sim.resumo.rolinhos, 460);
});

test('simulador: último Rolinho incompleto também é transportado e a massa fecha com a produção estimada', () => {
  const t = { talhao_id: 9, talhao: 'T9', area: 10, producao_caroco: 7000 }; // 105.000 kg = 47,7 Rolinhos
  const sim = simularColheita({ talhoes: [t], rendimentoPluma: 41.5, pesoRolinho: 2200, config: base() });
  assert.equal(sim.terminou, true);
  perto(sim.resumo.beneficiado_t, 105, 1e-6);
  perto(sim.resumo.pluma_t, 105 * 0.415, 1e-6);
  perto(sim.dias[sim.dias.length - 1].lavoura, 0);
});

test('simulador: sem dados mínimos explica o que falta; capacidade de transporte em Rolinhos inteiros', () => {
  assert.match(simularColheita({ talhoes: [talhao(1, 50)], config: { ...base(), colheita: { ...base().colheita, inicio: null } } }).motivo, /início da colheita/);
  assert.match(simularColheita({ talhoes: [talhao(1, 50)], config: { ...base(), algodoeiras: [] } }).motivo, /algodoeira/);
  assert.equal(capacidades({ colheita: {}, transporte: { caminhoes: 3, viagens_dia: 2, rolinhos_viagem: 9, eficiencia: 85 } }).transporte_rolinhos, 45); // 54 × 0,85 = 45,9
  // peso do Rolinho vazio: 2.200 kg
  assert.equal(simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: null, config: base() }).peso_rolinho, 2200);
});

test('simulador: validação da configuração gravada', () => {
  assert.ok(validarConfig({ colheita: { eficiencia: 120 } }).erro);
  assert.ok(validarConfig({ algodoeiras: [{ nome: '' }] }).erro);
  const ok = validarConfig(base());
  assert.equal(ok.erro, undefined);
  assert.equal(ok.config.algodoeiras[0].nome, 'Algodoeira A');
});

test('simulador: configuração gravada por safra (sscrop_algodao_simulador) e destinos das cargas de algodão', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { criarRepo } = require('../server/repo');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  const repo = criarRepo({ query });
  assert.equal(await repo.algodaoSimulador(77), null);
  const { config } = validarConfig(base());
  await repo.salvarAlgodaoSimulador(77, config, { nome: 'Ana' });
  await repo.salvarAlgodaoSimulador(77, { ...config, transporte: { ...config.transporte, caminhoes: 9 } }, { nome: 'Ana' });
  const lido = await repo.algodaoSimulador(77);
  assert.equal(lido.config.transporte.caminhoes, 9);
  assert.equal(lido.config.algodoeiras[0].nome, 'Algodoeira A');
  assert.equal(lido.atualizado_por, 'Ana');
  await query("INSERT INTO sscrop_colheitas (id, talhao_id, destino) VALUES (1, 10, 'Delta'), (2, 10, 'Ciaseeds'), (3, 11, 'Outra'), (4, 10, 'Delta')");
  assert.deepEqual(await repo.algodaoDestinos([10]), ['Ciaseeds', 'Delta']);
  await db.close();
});
