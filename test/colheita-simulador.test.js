'use strict';
// Simulador de planejamento operacional da colheita do algodão (server/colheita-simulador.js)

const test = require('node:test');
const assert = require('node:assert/strict');
const { simularColheita, dimensionarMetas, datasPivo, plumaAte, validarConfig, capacidades } = require('../server/colheita-simulador');

// 100 Rolinhos de 2.200 kg por dia: 10 ha/dia × 22.000 kg/ha (50 ha = 500 Rolinhos, 5 dias de colheita)
const talhao = (id, area, rolinhosHa = 10) => ({ talhao_id: id, talhao: `T${id}`, area, producao_caroco: (area * rolinhosHa * 2200) / 15 });
const base = (extra = {}) => ({
  colheita: { inicio: '2027-07-01', colhedoras: 1, ha_dia: 10, eficiencia: 100 },
  transporte: { caminhoes: 7, viagens_semana: 7, rolinhos_viagem: 10, eficiencia: 100 },
  algodoeiras: [{ id: 'a', nome: 'Algodoeira A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 100, transito: 0 }],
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
  const cfg = base({ transporte: { caminhoes: 20, viagens_semana: 7, rolinhos_viagem: 10, eficiencia: 100 },
    algodoeiras: [{ id: 'a', nome: 'A', capacidade_t: 110, eficiencia: 100, inicio: '2027-07-01', participacao: 100, transito: 0 }] }); // 50 Rolinhos/dia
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
  const cfg = base({ algodoeiras: [{ id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 50, inicio: '2027-07-03', participacao: 100, transito: 0 }] });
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
    { id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 70, transito: 0 },
    { id: 'b', nome: 'B', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 30, transito: 0 },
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
  assert.match(simularColheita({ talhoes: [talhao(1, 50)], config: { ...base(), colheita: { ...base().colheita, inicio: null } } }).motivo, /Sem data de colheita: T1/);
  assert.match(simularColheita({ talhoes: [talhao(1, 50)], config: { ...base(), algodoeiras: [] } }).motivo, /algodoeira/);
  assert.equal(capacidades({ colheita: {}, transporte: { caminhoes: 3, viagens_semana: 14, rolinhos_viagem: 9, eficiencia: 85 } }).viagens_semana, 35); // 42 × 0,85 = 35,7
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

test('simulador: cada pivô só é colhido a partir da sua data (informada, plantio + ciclo ou geral), colhedora espera se nenhum está pronto', () => {
  // T1 informado 10/07; T2 pelo plantio da SSCrop (01/02) + 160 dias = 10/07... T3 sem nada: data geral 01/07
  const cfg = base({ colheita: { inicio: '2027-07-01', ciclo: 160, colhedoras: 1, ha_dia: 10, eficiencia: 100 },
    pivos: { 1: { colheita: '2027-07-10' } } });
  assert.deepEqual(datasPivo({ talhao_id: 1 }, cfg), { plantio: null, plantio_origem: null, colheita: '2027-07-10', colheita_origem: 'informada' });
  assert.equal(datasPivo({ talhao_id: 2, plantio_sscrop: '2027-02-01' }, cfg).colheita, '2027-07-11');
  assert.equal(datasPivo({ talhao_id: 2, plantio_sscrop: '2027-02-01' }, cfg).colheita_origem, 'ciclo');
  assert.equal(datasPivo({ talhao_id: 3 }, cfg).colheita_origem, 'geral');
  // plantio informado no portal vale mais que o da SSCrop
  assert.equal(datasPivo({ talhao_id: 4, plantio_sscrop: '2027-02-01' }, { ...cfg, pivos: { 4: { plantio: '2027-02-11' } } }).colheita, '2027-07-21');

  const ts = [{ ...talhao(1, 20) }, { ...talhao(2, 20), plantio_sscrop: '2027-02-01' }, { ...talhao(3, 20) }];
  const sim = simularColheita({ talhoes: ts, rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  assert.equal(sim.ok, true);
  const t = Object.fromEntries(sim.talhoes.map((x) => [x.talhao, x]));
  assert.equal(t.T3.inicio, '2027-07-01'); assert.equal(t.T3.fim, '2027-07-02');
  // 03/07 a 09/07: ninguém pronto, colhedora parada
  assert.ok(sim.dias[2].aguardando_pivo && sim.dias[2].colhido_ha === 0);
  assert.equal(t.T1.inicio, '2027-07-10'); assert.equal(t.T2.inicio, '2027-07-12'); // T2 pronto em 11/07, mas a colhedora está no T1
  assert.equal(t.T2.atraso, 1);
  perto(sim.resumo.rolinhos, 600);
  // pivôs gravados: só datas válidas
  assert.deepEqual(validarConfig({ ...cfg, pivos: { 1: { colheita: '2027-07-10', plantio: 'x' }, abc: { colheita: '2027-01-01' }, 5: {}, 6: { fora: true }, 7: { fora: 'sim' }, 8: { dentro: true } } }).config.pivos,
    { 1: { plantio: null, colheita: '2027-07-10' }, 6: { plantio: null, colheita: null, fora: true }, 8: { plantio: null, colheita: null, dentro: true } });
});

test('simulador: plantio de cada talhão na SSCrop (primeira data, variedades)', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { criarRepo } = require('../server/repo');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  await query(`INSERT INTO sscrop_plantios (chave, talhao_id, data_inicial, variedade) VALUES
    ('1-10', 10, '2027-01-20', 'Algodão - TMG44'), ('2-10', 10, '2027-01-15', 'SEMENTE ALGODAO FM 985'), ('5-10', 10, '2026-10-10', 'Milheto'),
    ('3-11', 11, '0006-01-01', 'Algodão X'), ('4-12', 12, '2027-02-01', NULL), ('6-13', 13, '2027-02-03', 'ALGODAO TAURA')`);
  const r = await criarRepo({ query }).algodaoPlantios([10, 11, 12, 13]);
  // a cobertura (milheto) e o plantio sem variedade não contam
  assert.deepEqual(r, { 10: { data: '2027-01-15', variedade: 'SEMENTE ALGODAO FM 985, Algodão - TMG44' }, 13: { data: '2027-02-03', variedade: 'ALGODAO TAURA' } });
  await db.close();
});

test('simulador: caminhão só sai com a carga cheia; sugere o início do transporte; viagens por semana', () => {
  // 15 Rolinhos/dia (1,5 ha × 10), caminhão de 20: dia 1 forma a carga, dia 2 sai 1 carga (20), sobram 10...
  const cfg = base({ colheita: { inicio: '2027-07-01', colhedoras: 1, ha_dia: 1.5, eficiencia: 100 },
    transporte: { caminhoes: 1, viagens_semana: 7, rolinhos_viagem: 20, eficiencia: 100 } });
  const sim = simularColheita({ talhoes: [talhao(1, 6)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg }); // 60 Rolinhos, 4 dias
  assert.equal(sim.dias[0].transportados, 0);
  assert.equal(sim.dias[0].formando_carga, true);
  assert.deepEqual(sim.dias[0].gargalos, ['colheita']);
  assert.equal(sim.dias[1].transportados, 20);
  assert.equal(sim.resumo.sugestao_inicio_transporte, '2027-07-02');
  assert.equal(sim.resumo.primeiro_transporte, '2027-07-02');
  assert.ok(sim.dias.every((d) => d.transportados === 0 || d.transportados === 20));
  assert.equal(sim.resumo.viagens, 3);
  // início informado depois: nada sai antes; a lavoura acumula (gargalo transporte)
  const tarde = simularColheita({ talhoes: [talhao(1, 6)], rendimentoPluma: 40, pesoRolinho: 2200, config: { ...cfg, transporte: { ...cfg.transporte, inicio: '2027-07-04' } } });
  assert.equal(tarde.resumo.primeiro_transporte, '2027-07-04');
  perto(tarde.dias[2].lavoura, 45);
  assert.ok(tarde.dias[2].gargalos.includes('transporte'));
  // 3 viagens por semana com 1 caminhão: no máximo 1 por dia e 3 em cada 7 dias
  const sem = simularColheita({ talhoes: [talhao(1, 20)], rendimentoPluma: 40, pesoRolinho: 2200,
    config: { ...cfg, colheita: { ...cfg.colheita, ha_dia: 20 }, transporte: { ...cfg.transporte, viagens_semana: 3 } } }); // 200 Rolinhos no 1º dia
  assert.ok(sem.dias.every((d) => d.viagens <= 1));
  assert.equal(sem.dias.slice(0, 7).reduce((t, d) => t + d.viagens, 0), 3);
  assert.equal(sem.dias.slice(7, 14).reduce((t, d) => t + d.viagens, 0), 3);
  // configuração antiga ("viagens_dia") vale como por semana
  assert.equal(validarConfig({ transporte: { viagens_dia: 3 } }).config.transporte.viagens_semana, 3);
});

test('simulador: capacidade da algodoeira em Rolinhos por dia (× peso do Rolinho)', () => {
  const cfg = base({ algodoeiras: [{ id: 'a', nome: 'A', capacidade_t: 50, capacidade_unidade: 'rolinhos', eficiencia: 100, inicio: '2027-07-01', participacao: 100, transito: 0 }] });
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  perto(sim.algodoeiras[0].capacidade_efetiva_t, 110); // 50 Rolinhos × 2,2 t
  assert.equal(validarConfig(cfg).config.algodoeiras[0].capacidade_unidade, 'rolinhos');
  assert.equal(validarConfig(base()).config.algodoeiras[0].capacidade_unidade, 't');
});

test('simulador: trânsito até a algodoeira (padrão 1 dia): a carga chega no dia seguinte e só sai se a algodoeira estiver recebendo na chegada', () => {
  const alg = (extra) => [{ id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-02', participacao: 100, ...extra }];
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base({ algodoeiras: alg({}) }) });
  assert.equal(sim.algodoeiras[0].transito, 1);
  // sai em 01/07 (chega 02/07, quando abre), chega 70 por dia de 02/07 em diante
  assert.equal(sim.dias[0].transportados, 70);
  assert.equal(sim.dias[0].algodoeiras.a.recebidos, 0);
  assert.equal(sim.dias[0].algodoeiras.a.em_transito, 70);
  assert.equal(sim.dias[1].algodoeiras.a.recebidos, 70);
  assert.equal(sim.algodoeiras[0].primeiro_recebimento, '2027-07-02');
  assert.equal(sim.resumo.fim_transporte, '2027-07-08');
  assert.equal(sim.resumo.fim_entrega, '2027-07-09');
  perto(sim.resumo.beneficiado_t, 1100, 1e-3);
  // algodoeira abre em 03/07 com 1 dia de trânsito: a 1ª carga só sai em 02/07
  const tarde = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base({ algodoeiras: alg({ inicio: '2027-07-03' }) }) });
  assert.equal(tarde.resumo.primeiro_transporte, '2027-07-02');
  // 2 dias de trânsito
  const longe = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base({ algodoeiras: alg({ inicio: null, transito: 2 }) }) });
  assert.equal(longe.algodoeiras[0].primeiro_recebimento, '2027-07-03');
});

test('simulador: beneficiamento só começa com o mínimo de Rolinhos no pátio (a data sai da simulação)', () => {
  const alg = [{ id: 'a', nome: 'A', capacidade_t: 1000, eficiencia: 100, inicio: '2027-07-01', participacao: 100, transito: 0, min_inicio: 150 }];
  const sim = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base({ algodoeiras: alg }) });
  // chegam 70 por dia: 70, 140, 210 → começa no 3º dia (03/07)
  assert.equal(sim.algodoeiras[0].primeiro_recebimento, '2027-07-01');
  assert.equal(sim.algodoeiras[0].primeiro_beneficiamento, '2027-07-03');
  assert.equal(sim.algodoeiras[0].inicio_benef_motivo, 'minimo');
  assert.equal(sim.dias[0].algodoeiras.a.formando_minimo, true);
  assert.ok(!sim.dias[0].gargalos.includes('beneficiamento'));
  perto(sim.resumo.beneficiado_t, 1100, 1e-3);
  // mínimo maior que o volume total: começa quando não vem mais nada
  const grande = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: base({ algodoeiras: [{ ...alg[0], min_inicio: 9999 }] }) });
  assert.equal(grande.algodoeiras[0].inicio_benef_motivo, 'fim');
  assert.equal(grande.algodoeiras[0].primeiro_beneficiamento, grande.resumo.fim_entrega);
  perto(grande.resumo.beneficiado_t, 1100, 1e-3);
});

test('simulador: metas de pluma beneficiada até a data → colhedoras, caminhões e algodoeira necessários', () => {
  // 50 ha = 500 Rolinhos = 1.100 t caroço = 440 t pluma; algodoeira 220 t/dia (88 t pluma/dia), transito 0
  const alg = [{ id: 'a', nome: 'A', capacidade_t: 220, eficiencia: 100, inicio: null, participacao: 100, transito: 0 }];
  const cfg = base({ algodoeiras: alg, transporte: { caminhoes: 1, viagens_semana: 7, rolinhos_viagem: 10, eficiencia: 100 },
    metas: [{ data: '2027-07-03', pluma_t: 200 }] });
  const d = dimensionarMetas({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: cfg });
  assert.equal(d.cumpre_hoje, false);
  assert.equal(d.possivel, true);
  // 200 t de pluma = 500 t caroço até 03/07 (3 dias de algodoeira a 220 t/dia = 660 t): precisa colher e levar 500 t em 3 dias
  assert.ok(d.com_sugestao[0].pluma_t >= 200);
  assert.equal(d.fator_algodoeiras, 1);
  // conferindo que o mínimo é mínimo: uma colhedora a menos não cumpre
  const menos = simularColheita({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200,
    config: { ...cfg, colheita: { ...cfg.colheita, colhedoras: d.colhedoras.n - 1 }, transporte: { ...cfg.transporte, caminhoes: 300 } } });
  assert.ok(d.colhedoras.n === 1 || plumaAte(menos, '2027-07-03') / 1000 < 200);
  // meta acima da produção: impossível
  const demais = dimensionarMetas({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200, config: { ...cfg, metas: [{ data: '2027-08-01', pluma_t: 500 }] } });
  assert.equal(demais.possivel, false);
  assert.match(demais.motivo, /440 t de pluma/);
  // algodoeira pequena: precisa aumentar
  const peq = dimensionarMetas({ talhoes: [talhao(1, 50)], rendimentoPluma: 40, pesoRolinho: 2200,
    config: { ...cfg, algodoeiras: [{ ...alg[0], capacidade_t: 50 }], metas: [{ data: '2027-07-05', pluma_t: 300 }] } });
  assert.ok(peq.fator_algodoeiras > 1);
  assert.ok(peq.capacidade_t[0].necessaria > 50);
  assert.ok(peq.com_sugestao[0].pluma_t >= 300);
  assert.deepEqual(validarConfig({ metas: [{ data: '2027-07-05', pluma_t: 300 }, { data: 'x', pluma_t: '' }] }).config.metas, [{ data: '2027-07-05', pluma_t: 300 }, { data: null, pluma_t: null }]);
});

test('simulador: fechamento com os contratos (HVI antes do embarque, faturamento, recebimento, partes, metas)', () => {
  const { fecharContratos, metasDosContratos } = require('../server/colheita-simulador');
  // pluma acumulada fictícia: 10 t por dia a partir de 01/07
  const dias = Array.from({ length: 60 }, (_, i) => ({ data: `2027-${i < 31 ? '07' : '08'}-${String((i % 31) + 1).padStart(2, '0')}`, pluma_ac_kg: (i + 1) * 10000 }));
  const sim = { ok: true, dias, resumo: { pluma_t: 600 } };
  const contratos = [
    { id: 2, documento: 'B', produto: 'Algodão Pluma', unidade: '@', a_entregar: 200000 / 15, a_receber: 2000, moeda: 'US$', mes: '2027-09', prazo: { de: '2027-08-01', ate: '2027-09-30' } },
    { id: 1, documento: 'A', produto: 'Algodão Pluma', unidade: '@', a_entregar: 100000 / 15, a_receber: 1000, moeda: 'US$', mes: '2027-07', prazo: { de: '2027-07-20', ate: '2027-08-31' } },
    { id: 3, documento: 'C', produto: 'Algodão Pluma', unidade: '@', a_entregar: 1000000 / 15, a_receber: 5000, moeda: 'R$', mes: '2027-10', partes: [{ mes: '2027-10', fracao: 0.1 }, { mes: '2027-11', fracao: 0.9 }], prazo: { de: '2027-09-01', ate: '2027-10-31' } },
    { id: 4, documento: 'Caroço', produto: 'Algodão em caroço', unidade: '@', a_entregar: 1000, a_receber: 1, moeda: 'R$', mes: '2027-08' },
  ];
  const f = fecharContratos({ sim, contratos, config: { fechamento: { fardos_lote: 10000, kg_fardo: 2000, caminhoes_dia: 0, embarque: 'prazo' } } }); // um lote por contrato, sem limite de caminhões, pelo prazo do contrato
  assert.deepEqual(f.linhas.map((l) => `${l.documento}${l.parte}`), ['A0', 'B0', 'C0', 'C1']); // ordem de embarque; caroço fora
  const [a, b, c0, c1] = f.linhas;
  // A: 100 t prontas em 10/07; HVI até 05/07 (20/07 − 15) → 5 dias de atraso; embarque 25/07; receb. 02/08 (8 dias)
  assert.equal(a.pronto, '2027-07-10'); assert.equal(a.hvi_ate, '2027-07-05'); assert.equal(a.folga, -5); assert.equal(a.ok, false);
  assert.equal(a.embarque, '2027-07-25'); assert.equal(a.faturamento, '2027-07-25'); assert.equal(a.recebimento, '2027-08-02');
  assert.equal(a.mes_diferente, true);
  // B: acumulado 300 t em 30/07; HVI até 17/07 → atraso; embarque 14/08
  assert.equal(b.pronto, '2027-07-30'); assert.equal(b.embarque, '2027-08-14'); assert.equal(b.recebimento, '2027-08-22');
  // C: parte de outubro começa em 01/10; 100 t → acumulado 400 t em 09/08, folga até 16/09; a de novembro não chega (sem pluma)
  assert.equal(c0.embarque_inicio, '2027-10-01'); assert.equal(c0.ok, true); assert.equal(c0.embarque, '2027-10-01'); assert.equal(c0.valor, 500);
  assert.equal(c1.pronto, null); assert.equal(c1.recebimento, null); assert.equal(c1.embarque_fim, '2027-11-30');
  assert.equal(f.resumo.no_prazo, 1); assert.equal(f.resumo.atrasados, 2); assert.equal(f.resumo.sem_pluma, 1);
  // prazos editáveis
  const g = fecharContratos({ sim, contratos: [contratos[1]], config: { fechamento: { hvi_dias: 5, fatura_dias: 2, receb_dias: 10, fardos_lote: 10000, kg_fardo: 2000, caminhoes_dia: 0 } } });
  assert.equal(g.linhas[0].ok, true); assert.equal(g.linhas[0].embarque, '2027-07-20'); assert.equal(g.linhas[0].recebimento, '2027-08-01');
  // embarque pelo mês do casamento (padrão): B (casamento set, prazo desde 01/08) só começa em 01/09
  const h = fecharContratos({ sim, contratos, config: { fechamento: { fardos_lote: 10000, kg_fardo: 2000, caminhoes_dia: 0 } } });
  assert.equal(h.linhas.find((l) => l.documento === 'B').embarque_inicio, '2027-09-01');
  assert.equal(h.linhas.find((l) => l.documento === 'A').embarque_inicio, '2027-07-20'); // casamento jul, mas o prazo começa em 20/07
  assert.equal(validarConfig({ fechamento: { embarque: 'prazo' } }).config.fechamento.embarque, 'prazo');
  // metas: pluma acumulada até o prazo dos HVI
  assert.deepEqual(metasDosContratos(f), [{ data: '2027-07-05', pluma_t: 100 }, { data: '2027-07-17', pluma_t: 300 }, { data: '2027-09-16', pluma_t: 400 }, { data: '2027-10-17', pluma_t: 1300 }]);
  // validação
  assert.deepEqual(validarConfig({ fechamento: { hvi_dias: 15, receb_dias: '8', regras: { 12: 'total', x: 'lote', 13: 'outra' } } }).config.fechamento,
    { hvi_dias: 15, fatura_dias: null, receb_dias: 8, fardos_lote: null, kg_fardo: null, lotes_caminhao: null, caminhoes_dia: null, regras: { 12: 'total' } });
  assert.ok(validarConfig({ fechamento: { hvi_dias: 500 } }).erro);
});

test('simulador: fechamento por carregamento: lotes de 130 fardos × 200 kg, caminhões de pluma por dia, recebimento por caminhão ou após 100%', () => {
  const { fecharContratos } = require('../server/colheita-simulador');
  // 26 t de pluma por dia a partir de 01/07 (um lote por dia)
  const dias = Array.from({ length: 40 }, (_, i) => ({ data: somar('2027-07-01', i), pluma_ac_kg: (i + 1) * 26000 }));
  const sim = { ok: true, dias, resumo: { pluma_t: 1040 } };
  // contrato de 100 t = 4 lotes (26 + 26 + 26 + 22 t); embarque a partir de 10/07
  const c = { id: 7, documento: 'X', produto: 'Algodão Pluma', unidade: 'kg', a_entregar: 100000, a_receber: 1000, moeda: 'US$', mes: '2027-07', prazo: { de: '2027-07-10', ate: '2027-07-31', pagamento: '8 dias após o faturamento' } };
  const f = fecharContratos({ sim, contratos: [c], config: { fechamento: { caminhoes_dia: 1 } } });
  const l = f.linhas[0];
  assert.equal(l.lotes, 4); assert.equal(l.caminhoes, 4); assert.equal(l.regra, 'lote');
  // lotes prontos 01, 02, 03 e 04/07; HVI 15 dias → liberados 16, 17, 18 e 19/07; 1 caminhão por dia
  assert.equal(l.pronto_primeiro, '2027-07-01'); assert.equal(l.pronto, '2027-07-04'); assert.equal(l.folga, -6);
  assert.equal(l.embarque, '2027-07-16'); assert.equal(l.embarque_ultimo, '2027-07-19');
  assert.deepEqual(l.recebimentos.map((r) => [r.data, Math.round(r.kg), Math.round(r.valor)]), [['2027-07-24', 26000, 260], ['2027-07-25', 26000, 260], ['2027-07-26', 26000, 260], ['2027-07-27', 22000, 220]]);
  // pagamento "após a entrega de 100%": tudo 8 dias depois do último caminhão
  const t = fecharContratos({ sim, contratos: [{ ...c, prazo: { ...c.prazo, pagamento: '8 dias úteis após a entrega de 100% do produto' } }], config: { fechamento: { caminhoes_dia: 1 } } }).linhas[0];
  assert.equal(t.regra, 'total'); assert.deepEqual(t.recebimentos.map((r) => [r.data, r.kg]), [['2027-07-27', 100000]]);
  // regra trocada na tela; 2 lotes por caminhão, 1 caminhão por dia, tudo liberado em 25/07: 2 lotes em 25 e 2 em 26/07
  const u = fecharContratos({ sim, contratos: [{ ...c, prazo: { ...c.prazo, de: '2027-07-25' } }], config: { fechamento: { caminhoes_dia: 1, lotes_caminhao: 2, regras: { 7: 'total' } } } }).linhas[0];
  assert.equal(u.caminhoes, 2); assert.equal(u.regra, 'total'); assert.equal(u.embarque, '2027-07-25'); assert.equal(u.embarque_ultimo, '2027-07-26');
  assert.deepEqual(u.recebimentos.map((r) => r.data), ['2027-08-03']);
  // embarque a partir de 25/07 (HVI em dia): sem limite, tudo no início do embarque
  const v = fecharContratos({ sim, contratos: [{ ...c, prazo: { ...c.prazo, de: '2027-07-25' } }], config: { fechamento: { caminhoes_dia: 0 } } }).linhas[0];
  assert.equal(v.ok, true); assert.equal(v.embarque, '2027-07-25'); assert.equal(v.embarque_ultimo, '2027-07-25');
});

function somar(d, n) { return new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10); }

test('simulador: fechamento usa a fixação em R$ do contrato em US$ (parte fixada recebe em R$ × câmbio fixado)', () => {
  const { fecharContratos } = require('../server/colheita-simulador');
  const dias = [{ data: '2027-07-01', pluma_ac_kg: 1e9 }];
  const c = { id: 1, documento: 'F', produto: 'Algodão Pluma', unidade: 'kg', a_entregar: 52000, a_receber: 1000, moeda: 'US$', mes: '2027-08',
    prazo: { de: '2027-08-01', ate: '2027-08-31' }, fixacao_brl: { quantidade: 39000, cambio: 6, fracao: 0.75 } };
  const f = fecharContratos({ sim: { ok: true, dias, resumo: { pluma_t: 1e6 } }, contratos: [c], config: { fechamento: { caminhoes_dia: 0 } } });
  assert.deepEqual(f.linhas[0].valores, { 'US$': 250, 'R$': 4500 });
  assert.deepEqual(f.meses, [{ mes: '2027-08', simulado: { 'US$': 250, 'R$': 4500 }, casamento: { 'US$': 250, 'R$': 4500 } }]);
});
