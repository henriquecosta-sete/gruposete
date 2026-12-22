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
