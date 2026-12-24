'use strict';
/** Auditoria › Estoque por produto (server/auditoria-estoque.js): o cruzamento com dados montados à mão. */
const test = require('node:test');
const assert = require('node:assert');
const E = require('../server/auditoria-estoque');

const dados = () => ({
  produto: { id: 10, nome: 'CLORETO', unidade: 'kg' },
  estoque: { id: 99, debt_credit_type_id: 10, short_name: 'kg', initial_stock: '100.0', purchases: '1000.0', receipts: '900.0', applieds: '700.0', other_inputs: '50.0', other_outputs: '20.0', stock: '330.0' },
  compras: [
    { id: 1, quantidade: 600, recebido: 600, safra_id: '1', safra: 'Safra 25/26', data: '2025-08-01', fornecedor: 'Forn A' },
    { id: 2, quantidade: 400, recebido: 300, safra_id: '2', safra: 'Safra 26/27', data: '2026-09-01', fornecedor: 'Forn B' },
  ],
  recebimentos: [
    { id: 1, data: '2025-06-20', quantidade: 200, fornecedor: 'Forn A' }, // antes da safra
    { id: 2, data: '2025-08-02', quantidade: 400, fornecedor: 'Forn A', doc_tipo: 'NF', doc_numero: '55' },
    { id: 3, data: '2026-09-02', quantidade: 300, fornecedor: 'Forn B' }, // depois da safra
  ],
  aplicacoes: [
    { id: 7, agro_plot_id: 1, initial_date: '2025-07-10', quantity: '100', crop_id: 0, crop_name: 'Safra 24/25', done: true }, // no período, de outra safra
    { id: 8, agro_plot_id: 2, initial_date: '2025-10-10', quantity: '500', crop_id: 1, crop_name: 'Safra 25/26', done: true, doc_number: '12', farm_name: 'Prata', agro_plot_name: 'T1' },
    { id: 9, agro_plot_id: 3, initial_date: '2026-10-10', quantity: '100', crop_id: 2, done: true },
    { id: 10, agro_plot_id: 3, initial_date: '2026-11-10', quantity: '80', crop_id: 2, done: false }, // programada: fora
  ],
  outras: [
    { id: 1, move_type: 'input', other_move_date: '2025-09-01', quantity: '50', notes: 'bonificação' },
    { id: 2, move_type: 'output', other_move_date: '2026-12-31', quantity: '20', notes: 'sinistro' },
  ],
  transferencias: [{ id: 5, transfer_date: '62025-09-05', quantidade: '30', origin_id: 1, destiny_id: 2, item_id: 1 }],
  pontos: [{ id: 1, nome: 'Fazenda' }, { id: 2, nome: 'CD' }],
});

test('estoque por produto: conferência com a SSCrop, balanço da safra, compras × aplicado e histórico', () => {
  const safra = { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' };
  const r = E.montarCruzamento(dados(), { safra, hoje: '2026-12-23' });
  assert.deepEqual(r.conferencia.map((x) => [x.chave, x.sscrop, x.portal, x.diferenca]), [
    ['comprado', 1000, 1000, 0], ['recebido', 900, 900, 0], ['aplicado', 700, 700, 0],
    ['outras_entradas', 50, 50, 0], ['outras_saidas', 20, 20, 0], ['estoque', 330, 330, 0]]);
  assert.equal(r.conferencia_ok, true);
  // início = 100 (cadastro) + 200 (recebido antes); no período: +400 +50 −100 −500 → fim 150; hoje: +300 −100 −20 = 330
  assert.deepEqual([r.periodo.inicio, r.periodo.recebido, r.periodo.outras_entradas, r.periodo.aplicado, r.periodo.outras_saidas, r.periodo.fim, r.periodo.hoje_calculado, r.periodo.diferenca_hoje],
    [300, 400, 50, 600, 0, 150, 330, 0]);
  assert.equal(r.safra.em_andamento, false);
  assert.deepEqual(r.periodo.aplicado_por_safra.map((x) => x.quantidade), [500, 100]);
  assert.deepEqual(r.periodo.aplicado_por_safra.map((x) => x.safra), ['Safra 25/26', 'Safra 24/25']);
  // compras lançadas na safra × aplicado nos cultivos da safra
  assert.deepEqual([r.compras_safra.comprado, r.compras_safra.recebido, r.compras_safra.a_receber, r.compras_safra.aplicado, r.compras_safra.sobra], [600, 600, 0, 500, 100]);
  assert.deepEqual([r.programadas.n, r.programadas.quantidade], [1, 80]);
  // histórico do período, com o saldo acumulado; a transferência (data corrigida) não muda o saldo
  assert.deepEqual(r.historico.map((m) => [m.data, m.tipo, m.saldo]), [
    ['2025-07-10', 'aplicacao', 200], ['2025-08-02', 'recebimento', 600], ['2025-09-01', 'outra_entrada', 650],
    ['2025-09-05', 'transferencia', 650], ['2025-10-10', 'aplicacao', 150]]);
  assert.equal(r.historico.find((m) => m.tipo === 'transferencia').quem, 'Fazenda → CD');
  // o que falta nos movimentos aparece como diferença
  const d = dados(); d.outras.pop();
  const r2 = E.montarCruzamento(d, { safra, hoje: '2026-12-23' });
  assert.equal(r2.conferencia_ok, false);
  assert.deepEqual([r2.conferencia.find((x) => x.chave === 'outras_saidas').diferenca, r2.periodo.diferenca_hoje], [-20, 20]);
  // todo o histórico: começa no estoque inicial do cadastro
  const r3 = E.montarCruzamento(dados(), { safra: null, hoje: '2026-12-23' });
  assert.deepEqual([r3.periodo.inicio, r3.periodo.fim, r3.compras_safra.comprado, r3.historico.length], [100, 330, 1000, 9]);
  assert.equal(E.dataLimpa('62026-06-26'), '2026-06-26');
});

test('estoque por produto: combustível (compra entra direto, baixa é o abastecimento, busca desde o início da safra)', () => {
  const d = {
    produto: { id: 62897, nome: 'DIESEL', tipo_sistema: 'F', unidade: 'L' },
    estoque: { id: 1064, debt_credit_type_id: 62897, unit_name: 'Litro', initial_stock: '0.0', purchases: '1000.0', fuellings: '600.0', other_inputs: '0.0', other_outputs: '50.0' },
    compras: [
      { id: 1, quantidade: 400, recebido: null, safra_id: '0', safra: 'Safra 24/25', data: '2024-08-01', fornecedor: 'Posto' }, // antes da busca
      { id: 2, quantidade: 600, recebido: null, safra_id: '1', safra: 'Safra 25/26', data: '2025-08-01', fornecedor: 'Posto', doc_tipo: 'NF', doc_numero: '9' },
    ],
    abastecimentos: [
      { id: 1, fuelling_date: '2025-09-01', quantity: '300', machine_name: 'Trator 7 - ', stock_point_name: 'Tanque', horimetre: '1200.5', service_type_name: 'Plantio' },
      { id: 2, fuelling_date: '2026-08-01', quantity: '100', machine_name: 'Amarok', stock_point_name: 'Tanque' }, // depois da safra
    ],
    outras: [{ id: 1, move_type: 'output', other_move_date: '2025-10-01', quantity: '50' }],
    transferencias: [], pontos: [], desde: '2025-07-01',
  };
  const r = E.montarCruzamento(d, { safra: { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' }, hoje: '2026-12-23' });
  assert.equal(r.combustivel, true);
  assert.equal(r.unidade, 'Litro');
  assert.equal(r.estoque_sscrop, 350); // 0 + 1000 + 0 − 600 − 50
  assert.deepEqual(r.conferencia.map((x) => [x.chave, x.sscrop, x.portal]), [['comprado', 1000, 1000]]);
  assert.equal(r.conferencia_ok, true);
  const p = r.periodo;
  assert.deepEqual([p.inicio, p.recebido, p.aplicado, p.outras_saidas, p.fim, p.hoje_calculado, p.diferenca_hoje], [200, 600, 300, 50, 450, 350, 0]);
  assert.deepEqual(p.aplicado_por_safra, []);
  assert.deepEqual([r.compras_safra.comprado, r.compras_safra.recebido, r.compras_safra.a_receber, r.compras_safra.aplicado, r.compras_safra.sobra], [600, 600, 0, 300, 300]);
  assert.deepEqual(r.historico.map((m) => [m.data, m.tipo, m.saldo]), [['2025-08-01', 'recebimento', 800], ['2025-09-01', 'aplicacao', 500], ['2025-10-01', 'outra_saida', 450]]);
  assert.equal(r.historico[1].quem, 'Trator 7');
  assert.equal(E.eCombustivel({ tipo_sistema: 'I' }), false);

  // fazenda pelo vínculo do ponto: a compra de combustível vai pela fazenda do lançamento; o início não é conhecido (busca desde)
  d.compras[1].fazenda_id = 7;
  d.compras.push({ id: 3, quantidade: 100, safra_id: '1', safra: 'Safra 25/26', data: '2025-09-10', fornecedor: 'Posto', fazenda_id: 8 });
  d.estoque.purchases = '1100.0';
  d.abastecimentos[0].stock_point_id = 50; // tanque da fazenda 7
  d.abastecimentos[1].stock_point_id = 51; // sem vínculo
  d.outras[0].stock_point_id = 50;
  d.pontoFazenda = { 50: 7 };
  d.fazendas = [{ id: 7, nome: 'Fazenda Prata' }, { id: 8, nome: 'Fazenda São Miguel' }];
  const f = E.montarCruzamento(d, { safra: { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' }, fazenda: '7', hoje: '2026-12-23' });
  assert.deepEqual(f.fazendas, [{ id: '7', nome: 'Fazenda Prata' }]);
  assert.deepEqual([f.fazenda.nome, f.fazenda.inicio_desconhecido], ['Fazenda Prata', true]);
  assert.deepEqual([f.periodo.inicio, f.periodo.recebido, f.periodo.aplicado, f.periodo.outras_saidas, f.periodo.fim, f.periodo.diferenca_hoje], [0, 600, 300, 50, 250, null]);
  assert.deepEqual([f.compras_safra.comprado, f.compras_safra.aplicado, f.compras_safra.lista.length], [600, 300, 1]);
  assert.deepEqual(f.historico.map((m) => [m.tipo, m.saldo]), [['recebimento', 600], ['aplicacao', 300], ['outra_saida', 250]]);
  assert.equal(f.conferencia_ok, true); // a conferência continua do produto inteiro

  // combustível na safra: a compra vai pela data (como o abastecimento); antecipada lançada na safra e a do período
  // lançada em outra safra ficam avisadas
  d.compras.push({ id: 4, quantidade: 5000, safra_id: '1', safra: 'Safra 25/26', data: '2025-06-20', fornecedor: 'Fabiandra', fazenda_id: 7 }); // antes do início
  d.compras.push({ id: 5, quantidade: 70, safra_id: '0', safra: 'Safra 24/25', data: '2025-10-05', fornecedor: 'Neoagro', fazenda_id: 7 }); // no período, outra safra
  const g = E.montarCruzamento(d, { safra: { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' }, fazenda: '7', hoje: '2026-12-23' });
  assert.equal(g.compras_safra.criterio, 'periodo');
  assert.equal(g.compras_safra.comprado, 670); // 600 + 70; a de 20/06/2025 não entra
  assert.deepEqual(g.compras_safra.fora_do_periodo, { n: 1, quantidade: 5000, safras: ['Safra 25/26'] });
  assert.deepEqual(g.compras_safra.outra_safra, { n: 1, quantidade: 70, safras: ['Safra 24/25'] });
});

test('estoque por produto: insumo por fazenda (pontos vinculados; transferência entre fazendas é saída e entrada)', () => {
  const d = dados();
  // pontos: 1 = Fazenda (fazenda 7), 2 = CD (fazenda 8); a transferência 1 → 2 sai da 7 e entra na 8
  d.recebimentos.forEach((r) => { r.ponto_estoque_id = 1; });
  d.recebimentos[2].ponto_estoque_id = 2;
  d.aplicacoes.forEach((a) => { a.stock_point_id = 1; });
  d.outras[0].stock_point_id = 2;
  d.outras[1].stock_point_id = 1;
  d.compras[0].fazenda_id = 7;
  d.pontoFazenda = { 1: '7', 2: '8' };
  d.fazendas = [{ id: '7', nome: 'Prata' }, { id: '8', nome: 'CD Luís' }];
  const safra = { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' };
  const f7 = E.montarCruzamento(d, { safra, fazenda: '7', hoje: '2026-12-23' });
  // antes da safra: +200 (o inicial 100 do cadastro fica fora); no período: −100 +400 −30 (transf.) −500
  assert.deepEqual([f7.periodo.inicio, f7.periodo.transf_saida, f7.periodo.transf_entrada, f7.periodo.fim], [200, 30, 0, -30]);
  assert.equal(f7.fazenda.inicial_fora, true);
  assert.deepEqual(f7.historico.map((m) => [m.tipo, m.saldo]), [['aplicacao', 100], ['recebimento', 500], ['transferencia', 470], ['aplicacao', -30]]);
  const f8 = E.montarCruzamento(d, { safra, fazenda: '8', hoje: '2026-12-23' });
  assert.deepEqual([f8.periodo.inicio, f8.periodo.outras_entradas, f8.periodo.transf_entrada, f8.periodo.fim], [0, 50, 30, 80]);
  assert.deepEqual(f8.pontos_sem_fazenda, []);
  // as fazendas somadas + o inicial do cadastro = o estoque do produto
  const t7 = f7.periodo.hoje_calculado; const t8 = f8.periodo.hoje_calculado;
  assert.equal(t7 + t8 + 100, E.montarCruzamento(d, { safra, hoje: '2026-12-23' }).periodo.hoje_calculado);
  // sem vínculo: os pontos com movimento aparecem
  d.pontoFazenda = { 1: '7' };
  assert.deepEqual(E.montarCruzamento(d, { safra, fazenda: '7', hoje: '2026-12-23' }).pontos_sem_fazenda.map((x) => [x.nome, x.movimentos]), [['CD', 2]]);
});

test('estoque por produto: combustível com o saldo de cada tanque (compra no ponto padrão, início da fazenda conhecido)', () => {
  // estoque hoje = 0 + 1000 + 0 − 600 − 50 = 350; busca desde 2025-07-01
  const d = {
    produto: { id: 62897, nome: 'DIESEL', tipo_sistema: 'F', unidade: 'L' },
    estoque: { id: 1064, debt_credit_type_id: 62897, unit_name: 'Litro', initial_stock: '0.0', purchases: '1000.0', fuellings: '600.0', other_inputs: '0.0', other_outputs: '50.0' },
    compras: [
      { id: 1, quantidade: 400, safra_id: '0', safra: 'Safra 24/25', data: '2024-08-01', fornecedor: 'Posto', fazenda_id: 7 },
      { id: 2, quantidade: 600, safra_id: '1', safra: 'Safra 25/26', data: '2025-08-01', fornecedor: 'Posto', fazenda_id: 8 }, // lançada para a outra fazenda
    ],
    abastecimentos: [{ id: 1, fuelling_date: '2025-09-01', quantity: '300', stock_point_id: 50 }, { id: 2, fuelling_date: '2025-09-02', quantity: '20', stock_point_id: 51 }],
    outras: [], desde: '2025-07-01',
    transferencias: [
      { id: 1, transfer_date: '2025-03-01', quantidade: '100', origin_id: 50, destiny_id: 51 }, // antes da busca
      { id: 2, transfer_date: '2025-10-01', quantidade: '200', origin_id: 50, destiny_id: 51 }, // no período: da fazenda 7 para a 8
    ],
    pontos: [{ id: 50, nome: 'Tanque Prata' }, { id: 51, nome: 'Tanque SM' }],
    pontoFazenda: { 50: '7', 51: '8' }, fazendas: [{ id: 7, nome: 'Prata' }, { id: 8, nome: 'São Miguel' }],
    // antes da busca: no tanque 51 saíram 30 (abastecimentos) — o 50 é o padrão e sai do total
    antes: { padrao_id: '50', padrao_nome: 'Tanque Prata', pontos: [{ id: '50', nome: 'Tanque Prata', padrao: true }, { id: '51', nome: 'Tanque SM', padrao: false }], movimento: { 51: -30 }, calculado_em: '2026-12-24T10:00:00Z' },
  };
  const safra = { id: '1', nome: 'Safra 25/26', de: '2025-07-01', ate: '2026-06-30' };
  const r = E.montarCruzamento(d, { safra, hoje: '2026-12-24' });
  // total no início: 350 − (600 − 300 − 20) = 70; tanque 51: −30 + 100 (transferência de antes) = 70; o padrão: 70 − 70 = 0
  assert.equal(r.periodo.inicio, 70);
  assert.deepEqual(r.tanques.map((t) => [t.nome, t.padrao, t.inicio, t.hoje]), [['Tanque Prata', true, 0, 100], ['Tanque SM', false, 70, 250]]);
  assert.equal(r.tanques.reduce((s, t) => s + t.hoje, 0), r.estoque_sscrop);
  assert.equal(r.compra_no_ponto, 'Tanque Prata');
  // na fazenda 7: a compra lançada para a 8 entra no tanque padrão (Prata) e sai por transferência
  const f = E.montarCruzamento(d, { safra, fazenda: '7', hoje: '2026-12-24' });
  assert.equal(f.fazenda.inicio_desconhecido, false);
  assert.deepEqual([f.periodo.inicio, f.periodo.recebido, f.periodo.aplicado, f.periodo.transf_saida, f.periodo.hoje_calculado], [0, 600, 300, 200, 100]);
  const g = E.montarCruzamento(d, { safra, fazenda: '8', hoje: '2026-12-24' });
  assert.deepEqual([g.periodo.inicio, g.periodo.recebido, g.periodo.transf_entrada, g.periodo.hoje_calculado], [70, 0, 200, 250]);
  assert.deepEqual(g.compras_safra.lista.map((c) => c.id), [2]); // o "comprado na safra" continua pela fazenda do lançamento
  // sem o histórico dos tanques: o início da fazenda não é conhecido e a compra vai pela fazenda do lançamento
  const h = E.montarCruzamento({ ...d, antes: null }, { safra, fazenda: '8', hoje: '2026-12-24' });
  assert.deepEqual([h.fazenda.inicio_desconhecido, h.periodo.recebido, h.tanques], [true, 600, null]);
});

test('estoque por produto (rota): a consulta fica gravada, o histórico dos tanques só é refeito se o passado mudar', async () => {
  const fs = require('fs');
  const path = require('path');
  const express = require('express');
  const { rotasAuditoria } = require('../server/rotas/auditoria');
  const { criarRepo } = require('../server/repo');
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  await query("INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema) VALUES (62897, 'DIESEL', 0, 1, 'F')");
  await query("INSERT INTO sscrop_safras (id, nome, data_inicial, data_final) VALUES (1, 'Safra 26/27', '2026-10-01', '2027-09-30')");
  // SSCrop falsa: 100 L de abastecimento antes da safra (no tanque 51) e 30 no período (no padrão 50)
  const est = { id: 1064, debt_credit_type_id: 62897, initial_stock: '0', purchases: '1000', fuellings: '130', other_inputs: '0', other_outputs: '0', stock: '870' };
  const fuellings = [{ id: 1, fuel_id: 1064, stock_point_id: 51, fuelling_date: '2026-05-01', quantity: '100' }, { id: 2, fuel_id: 1064, stock_point_id: 50, fuelling_date: '2026-11-01', quantity: '30' }];
  let chamadas = 0;
  const api = {
    get: async (c) => { chamadas++; return c === '/reports/stock_fuels' ? [est] : []; },
    paginar: async function* (c, { params } = {}) {
      chamadas++;
      const f = params?.filters || {};
      if (c === '/stock_points') yield [{ id: 50, stock_point_name: 'Padrão', used_in: 'F', default: true }, { id: 51, stock_point_name: 'Outro', used_in: 'F', default: false }];
      else if (c === '/reports/fuellings') yield fuellings.filter((r) => (!f.n_stock_point_id || r.stock_point_id === f.n_stock_point_id)
        && (!f.g_fuelling_date || r.fuelling_date >= f.g_fuelling_date) && (!f.l_fuelling_date || r.fuelling_date <= f.l_fuelling_date));
      else yield [];
    },
  };
  const app = () => {
    const a = express(); const router = express.Router();
    a.use(express.json()); a.use((req, res, next) => { req.sscropUsuario = { id: 'x', nome: 'Auditor' }; next(); });
    rotasAuditoria(router, { repo: criarRepo({ query, dialeto: 'postgres' }), api, rota: (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(500).json({ error: e.message }); } }, podeVerAuditoria: () => true });
    a.use(router); return a.listen(0);
  };
  const pedir = async (srv, url, corpo) => (await fetch(`http://127.0.0.1:${srv.address().port}${url}`, corpo ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) } : {})).json();
  const s1 = app();
  try {
    let r = await pedir(s1, '/auditoria/estoque?produto=62897&safra=1');
    assert.equal(r.tanques_desatualizado, true);
    assert.ok((await pedir(s1, '/auditoria/estoque/tanques', { produto: 62897, safra: 1 })).ok);
    r = await pedir(s1, '/auditoria/estoque?produto=62897&safra=1');
    assert.deepEqual([r.tanques_desatualizado, r.passado_mudou], [false, null]);
    assert.deepEqual(r.tanques.map((t) => [t.nome, t.inicio, t.hoje]), [['Padrão', 1000, 970], ['Outro', -100, -100]]);
  } finally { s1.close(); }
  // outra instância (o servidor sem memória): abre pela consulta gravada, sem ir à SSCrop
  const s2 = app();
  try {
    chamadas = 0;
    let r = await pedir(s2, '/auditoria/estoque?produto=62897&safra=1');
    assert.equal(chamadas, 0);
    assert.equal(r.tanques_desatualizado, false);
    // lançaram 20 L de abastecimento com data de antes da safra: na consulta de novo, o passado mudou e o histórico é refeito
    fuellings.push({ id: 3, fuel_id: 1064, stock_point_id: 51, fuelling_date: '2026-06-01', quantity: '20' });
    est.fuellings = '150'; est.stock = '850';
    r = await pedir(s2, '/auditoria/estoque?produto=62897&safra=1&atualizar=1');
    assert.deepEqual([r.tanques_desatualizado, r.passado_mudou], [true, { abastecido: 20 }]);
    await pedir(s2, '/auditoria/estoque/tanques', { produto: 62897, safra: 1 });
    r = await pedir(s2, '/auditoria/estoque?produto=62897&safra=1');
    assert.equal(r.tanques_desatualizado, false);
    assert.deepEqual(r.tanques.map((t) => [t.nome, t.inicio, t.hoje]), [['Padrão', 1000, 970], ['Outro', -120, -120]]);
  } finally { s2.close(); }
});
