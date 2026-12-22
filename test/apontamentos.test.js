'use strict';
/**
 * Apontamento diário da área colhida (Lavouras › Apontar colheita): a área colhida do talhão é a soma dos apontamentos;
 * a área já digitada entra como "informado antes". Banco PGlite em memória (não toca no banco do dev).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { criarRepo } = require('../server/repo');

test('apontamentos: soma vai para a área colhida, o digitado antes entra, chegar na área conclui, excluir refaz a soma', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), params)).rows; };
  const repo = criarRepo({ query, dialeto: 'postgres' });
  const eu = { nome: 'Teste' };

  await repo.gravarColheitaTalhao(7, { areaColhida: 127.77, concluido: false }, eu);
  let r = await repo.incluirApontamento(7, { data: '2027-01-10', area: 20, areaTalhao: 160 }, eu);
  assert.deepEqual(r.apontamentos.map((a) => [a.area, a.observacao]), [[127.77, 'informado antes'], [20, null]]);
  assert.equal(r.total, 147.77);
  assert.equal(r.concluido, false);
  let [c] = await repo.colheitaTalhoes();
  assert.equal(Number(c.area_colhida), 147.77);
  assert.equal(Number(c.apontamentos), 2);

  r = await repo.incluirApontamento(7, { data: '2027-01-11', area: 12.23, areaTalhao: 160 }, eu);
  assert.equal(r.total, 160);
  assert.equal(r.concluido, true); // chegou na área do talhão

  const ultimo = r.apontamentos.find((a) => a.area === 12.23);
  r = await repo.excluirApontamento(7, ultimo.id, { areaTalhao: 160 }, eu);
  assert.equal(r.total, 147.77);
  assert.equal(r.apontamentos.length, 2);
  [c] = await repo.colheitaTalhoes();
  assert.equal(Number(c.area_colhida), 147.77);

  // talhão sem nada digitado: só o apontamento novo
  r = await repo.incluirApontamento(8, { data: '2027-01-12', area: 5.5 }, eu);
  assert.deepEqual(r.apontamentos.map((a) => a.area), [5.5]);
  await db.close();
});

test('apontamentos pela rota: talhão colhido não recebe lançamento; reabrir só o administrador; a área não vem do corpo', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { rotasLavouras } = require('../server/rotas/lavouras');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), params)).rows; };
  const repo = { ...criarRepo({ query, dialeto: 'postgres' }), talhaoExiste: async () => true };
  const rotas = {};
  const reg = (m) => (p, h) => { rotas[`${m} ${p}`] = h; };
  rotasLavouras({ get: reg('GET'), post: reg('POST'), delete: reg('DELETE') }, {
    repo, cfg: {}, classificar: null, rota: (fn) => fn, podeFecharTalhao: () => true, podeAdministrar: (u) => u.admin === true,
  });
  const chamar = async (rotaNome, { params = {}, body = {}, query: qs = {}, admin = false } = {}) => {
    let st = 200; let out;
    await rotas[rotaNome]({ params, body, query: qs, sscropUsuario: { nome: admin ? 'Adm' : 'Op', admin } },
      { status(x) { st = x; return this; }, json(x) { out = x; return this; } });
    return { st, out };
  };
  let r = await chamar('POST /talhoes/:id/apontamentos', { params: { id: '9' }, body: { data: '2026-12-20', area: 50, area_talhao: 50 } });
  assert.equal(r.out.concluido, true); // chegou na área: colhido
  r = await chamar('POST /talhoes/:id/apontamentos', { params: { id: '9' }, body: { data: '2026-12-21', area: 1 } });
  assert.equal(r.st, 409);
  r = await chamar('DELETE /talhoes/:id/apontamentos/:apontamento', { params: { id: '9', apontamento: 'x' } });
  assert.equal(r.st, 409);
  r = await chamar('POST /talhoes/:id/colheita', { params: { id: '9' }, body: { concluido: false } });
  assert.equal(r.st, 403);
  r = await chamar('POST /talhoes/:id/colheita', { params: { id: '9' }, body: { concluido: false, area_colhida: 999 }, admin: true });
  assert.equal(r.st, 200);
  assert.equal(r.out.area_colhida, 50); // a soma, não o que veio no corpo
  r = await chamar('POST /talhoes/:id/apontamentos', { params: { id: '9' }, body: { data: '2026-12-21', area: 1 } });
  assert.equal(r.out.total, 51);
  await db.close();
});
