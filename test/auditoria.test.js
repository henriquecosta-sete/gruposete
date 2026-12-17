'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { cruzarInsumos, numerosDoc, quantidadeEstoque, catalogoInsumos, pareceInsumo } = require('../server/auditoria');
const { rotasAuditoria } = require('../server/rotas/auditoria');
const { criarRepo } = require('../server/repo');

test('nº das notas no documento do recebimento e tonelada em kg', () => {
  assert.deepEqual(numerosDoc('14872/14873'), ['14872', '14873']);
  assert.deepEqual(numerosDoc('NF 000123'), ['123']);
  assert.deepEqual(numerosDoc(''), []);
  assert.deepEqual(quantidadeEstoque('47.329', 'TO'), { qtd: 47329, un: 'kg' });
  assert.deepEqual(quantidadeEstoque('10', 'UN'), { qtd: 10, un: 'un' });
});

test('cruzamento nota a nota: recebida, diferente, sem recebimento, remessa e recebido sem nota', () => {
  const notas = [
    { chave: 'a', numero: '81554', emissao: '2026-10-02', fornecedor: 'Mosaic', destinatario: 'Tomas', valor_total: '118433.25' },
    { chave: 'b', numero: '82687', emissao: '2026-10-24', fornecedor: 'Mosaic', destinatario: 'Tomas', valor_total: '121506.12' },
    { chave: 'c', numero: '82473', emissao: '2026-10-20', fornecedor: 'Mosaic', destinatario: 'Tomas', valor_total: '122331.90' },
    { chave: 'd', numero: '68736', emissao: '2025-11-14', fornecedor: 'Mosaic', destinatario: 'Tomas', valor_total: '100740.68' },
    { chave: 'e', numero: '8725', emissao: '2026-10-27', fornecedor: 'Mosaic', destinatario: 'Tomas', valor_total: '13300' },
  ];
  const itens = [
    { nota_chave: 'a', descricao: 'KCL', cfop: '6101', unidade: 'TO', quantidade: '47.329' },
    { nota_chave: 'b', descricao: 'KCL', cfop: '6101', unidade: 'TO', quantidade: '48.557' },
    { nota_chave: 'c', descricao: 'KCL', cfop: '6101', unidade: 'TO', quantidade: '48.887' },
    { nota_chave: 'd', descricao: 'FERT', cfop: '6923', unidade: 'TO', quantidade: '49.586' },
    { nota_chave: 'e', descricao: 'SOJA GRAOS', cfop: '5201', unidade: 'KG', quantidade: '7980' },
  ];
  const recebimentos = [
    { id: 1, data: '2026-10-08', doc_recebimento: '81554', quantidade: '47329.0' },
    { id: 2, data: '2026-10-29', doc_recebimento: '082687', quantidade: '48720.0' },
    { id: 3, data: '2026-11-20', doc_recebimento: '99999', quantidade: '1000.0' },
  ];
  const r = cruzarInsumos({ notas, itens, recebimentos });
  const sit = Object.fromEntries(r.linhas.map((l) => [l.numero, l.situacao]));
  assert.deepEqual(sit, { 81554: 'ok', 82687: 'diferenca', 82473: 'sem_recebimento', 68736: 'sem_recebimento', 8725: 'sem_recebimento' });
  assert.equal(r.linhas.find((l) => l.numero === '82687').diferenca, 163);
  assert.equal(r.linhas.find((l) => l.numero === '68736').compra, false); // remessa por conta e ordem
  assert.equal(r.linhas.find((l) => l.numero === '8725').compra, false); // devolução: o fornecedor devolvendo o que comprou da fazenda
  assert.deepEqual(r.sem_nota.map((x) => x.id), [3]);
  assert.equal(r.totais.notas, 3); // só compra
  assert.equal(r.totais.pendentes, 1);
  assert.equal(r.totais.quantidade_pendente, 48887);
  assert.equal(r.totais.recebido, 47329 + 48720);
  assert.equal(r.totais.outras, 2);
  assert.equal(r.totais.unidade, 'kg');
});

test('rotas da auditoria: fornecedor pelo CNPJ (pessoa do lançamento da compra), contratado × recebido', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  await query(`INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, destinatario, valor_total) VALUES
    ('n1', 'nfe', '81554', '2026-10-02', 'Mosaic Potassio', '31.009.644/0001-74', 'Tomas', 118433.25),
    ('n2', 'nfe', '82473', '2026-10-20', 'Mosaic Potassio', '31.009.644/0001-74', 'Tomas', 122331.90),
    ('n3', 'nfe', '500', '2026-10-20', 'Outro Ltda', '11.111.111/0001-11', 'Tomas', 10)`);
  await query(`INSERT INTO sscrop_notas_itens (chave, nota_chave, n_item, descricao, cfop, unidade, quantidade) VALUES
    ('n1-1', 'n1', 1, 'KCL', '6101', 'TO', 47.329), ('n2-1', 'n2', 1, 'KCL', '6101', 'TO', 48.887), ('n3-1', 'n3', 1, 'X', '5102', 'UN', 1)`);
  await query("INSERT INTO sscrop_pessoas (id, nome, documento) VALUES (9, 'STRATOS LTDA', '31.009.644/0001-74'), (8, 'Outro Ltda', '11.111.111/0001-11')");
  await query("INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema) VALUES (63453, 'Cloreto de Potássio em Pó', 0, 1, 'I'), (70, 'Outro', 0, 1, 'I')");
  await query(`INSERT INTO sscrop_lancamentos (id, tipo_dc, data, pessoa_id, doc_numero, cotacao) VALUES
    (1949066, 'D', '2026-06-01', 9, 'contrato de compra', 5.78), (5, 'D', '2026-06-01', 8, 'x', null)`);
  await query('INSERT INTO sscrop_itens_compra (id, lancamento_id, tipo_id, quantidade, valor) VALUES (77, 1949066, 63453, 1000000, 480000), (78, 5, 70, 10, 10)');
  await query(`INSERT INTO sscrop_recebimentos_insumos (id, item_id, data, doc_numero, quantidade) VALUES
    (1, 77, '2026-10-08', '81554', 47329), (2, 78, '2026-10-09', '81554', 5), (3, 77, '2026-11-20', '99999', 1000)`);
  const app = express();
  const router = express.Router();
  const rota = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(500).json({ error: e.message }); } };
  let libera = true;
  app.use(express.json());
  app.use((req, res, next) => { req.sscropUsuario = { id: 'x', nome: 'Auditor' }; next(); });
  // SSCrop falsa: só a nota 501 tem PDF
  const baixados = [];
  const api = { baixar: async (c) => { baixados.push(c); if (c === '/nfe_receiveds/501/download.pdf') return { conteudo: Buffer.from('%PDF-1.4 teste'), tipo: 'application/pdf' };
    const e = new Error('404'); e.status = 404; throw e; } };
  rotasAuditoria(router, { repo: criarRepo({ query, dialeto: 'postgres' }), api, rota, podeVerAuditoria: () => libera });
  app.use(router);
  const srv = app.listen(0);
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const f = await (await fetch(`${url}/auditoria/insumos/fornecedores`)).json();
    assert.equal(f.fornecedores[0].doc, '31009644000174'); // com recebimento primeiro
    assert.equal(f.fornecedores[0].nome_sscrop, 'STRATOS LTDA');
    assert.equal(f.fornecedores[0].recebimentos, 2);
    const r = await (await fetch(`${url}/auditoria/insumos?doc=31.009.644/0001-74`)).json();
    assert.deepEqual(r.linhas.map((l) => [l.numero, l.situacao]), [['81554', 'ok'], ['82473', 'sem_recebimento']]);
    assert.deepEqual(r.sem_nota.map((x) => x.id), [3]); // o recebimento do outro fornecedor com o mesmo nº não entra
    assert.equal(r.fornecedor.nome_sscrop, 'STRATOS LTDA');
    assert.equal(r.linhas[0].recebimentos[0].insumo, 'Cloreto de Potássio em Pó');
    assert.deepEqual(r.compras.map((c) => [c.insumo, c.comprado, c.recebido, c.saldo, c.moeda]), [['Cloreto de Potássio em Pó', 1000000, 48329, 951671, 'US$']]);
    assert.equal((await fetch(`${url}/auditoria/insumos?doc=1`)).status, 400);
    // DANFE: o PDF da SSCrop pelo id da nota; sem PDF ou nota de serviço → mensagem
    await query("UPDATE sscrop_notas_compra SET id_sscrop = 501, serie = '1' WHERE chave = 'n1'");
    await query("UPDATE sscrop_notas_compra SET id_sscrop = 502 WHERE chave = 'n2'");
    const pdf = await fetch(`${url}/auditoria/insumos/nota/n1/danfe`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match(pdf.headers.get('content-disposition'), /inline; filename="DANFE-81554-1\.pdf"/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).toString(), '%PDF-1.4 teste');
    const sem = await fetch(`${url}/auditoria/insumos/nota/n2/danfe`);
    assert.equal(sem.status, 404);
    assert.match(await sem.text(), /não tem o PDF/);
    assert.equal((await fetch(`${url}/auditoria/insumos/nota/nao-existe/danfe`)).status, 404);
    await query("INSERT INTO sscrop_notas_compra (chave, tipo, id_sscrop, numero, emissao, fornecedor) VALUES ('s1', 'nfse', 900, '7', '2026-10-02', 'Serviço')");
    assert.match(await (await fetch(`${url}/auditoria/insumos/nota/s1/danfe`)).text(), /Só NF-e/);
    await query("DELETE FROM sscrop_notas_compra WHERE chave = 's1'");
    assert.deepEqual(baixados, ['/nfe_receiveds/501/download.pdf', '/nfe_receiveds/502/download.pdf']);
    libera = false;
    assert.equal((await fetch(`${url}/auditoria/insumos/nota/n1/danfe`)).status, 403);
    libera = true;
    // classificação manual: "não é insumo" tira do alerta, com quem e por quê; desfazer volta
    const painel = async () => (await (await fetch(`${url}/auditoria/insumos/painel`)).json());
    const sitDe = async (n) => (await painel()).linhas.find((l) => l.numero === n);
    assert.equal((await sitDe('82473')).situacao, 'sem_recebimento');
    assert.equal((await painel()).pode_classificar, true);
    const post = (corpo) => fetch(`${url}/auditoria/insumos/classificar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    assert.equal((await post({ chave: 'n2', classificacao: 'nao_insumo', motivo: '' })).status, 400); // sem motivo
    assert.equal((await post({ chave: 'n2', classificacao: 'nao_insumo', motivo: 'utensílio' })).status, 200);
    let l = await sitDe('82473');
    assert.equal(l.situacao, 'nao_insumo');
    assert.equal(l.situacao_calculada, 'sem_recebimento');
    assert.deepEqual([l.marcada.por, l.marcada.motivo], ['Auditor', 'utensílio']);
    assert.equal((await painel()).fornecedores.find((f) => f.doc === '31009644').sem_recebimento, 0);
    assert.equal((await post({ chave: 'n2', classificacao: 'desfeita' })).status, 200);
    l = await sitDe('82473');
    assert.equal(l.situacao, 'sem_recebimento');
    assert.deepEqual(l.historico.map((h) => h.classificacao), ['nao_insumo', 'desfeita']);
    // o lançamento da compra como está na SSCrop: itens, recebido e recebimentos de cada um
    const lanc = await (await fetch(`${url}/auditoria/insumos/lancamento/1949066`)).json();
    assert.equal(lanc.pessoa, 'STRATOS LTDA');
    assert.deepEqual(lanc.itens.map((i) => [i.insumo, i.quantidade, i.recebido, i.recebimentos.length]), [['Cloreto de Potássio em Pó', 1000000, 48329, 2]]);
    assert.equal((await fetch(`${url}/auditoria/insumos/lancamento/123`)).status, 404);
    assert.equal((await fetch(`${url}/auditoria/insumos/lancamento/x`)).status, 400);
    // nota da filial (mesma raiz de CNPJ) casa com o recebimento lançado na pessoa da matriz
    assert.deepEqual((await painel()).sem_nota.map((x) => [x.id, x.forma]), [[3, 'nota']]);
    await query("INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, destinatario, valor_total) VALUES ('n4', 'nfe', '99999', '2026-11-18', 'Mosaic Filial', '31.009.644/0002-55', 'Tomas', 2500)");
    await query("INSERT INTO sscrop_notas_itens (chave, nota_chave, n_item, descricao, cfop, unidade, quantidade) VALUES ('n4-1', 'n4', 1, 'KCL', '6101', 'TO', 1)");
    const p2 = await painel();
    assert.equal(p2.sem_nota.length, 0);
    assert.equal(p2.linhas.find((x) => x.numero === '99999').situacao, 'ok');
    assert.equal(p2.linhas.find((x) => x.numero === '99999').emitente_doc, '31009644000255');
    assert.deepEqual(p2.fornecedores.find((f) => f.doc === '31009644').cnpjs, ['31009644000174', '31009644000255']);
    libera = false;
    assert.equal((await fetch(`${url}/auditoria/insumos?doc=31009644000174`)).status, 403);
  } finally { srv.close(); }
});

test('despesa lançada pela nota: não insumo sai do alerta; recebimento no item da despesa conta; t × kg; unidade a conferir', () => {
  const nota = (chave, numero, id) => ({ chave, numero, id_sscrop: id, emissao: '2026-10-01', fornecedor: 'F', valor_total: '10' });
  const notas = [nota('a', '1', 11), nota('b', '2', 12), nota('c', '3', 13), nota('d', '4', 14), nota('e', '5', 15)];
  const itens = [
    { nota_chave: 'a', descricao: 'PEÇA', cfop: '5102', unidade: 'UN', quantidade: '2' },
    { nota_chave: 'b', descricao: 'ADUBO', cfop: '5102', unidade: 'KG', quantidade: '51000' },
    { nota_chave: 'c', descricao: 'CALCARIO', cfop: '5102', unidade: 'tn', quantidade: '52.24' },
    { nota_chave: 'd', descricao: 'SEMENTE', cfop: '5102', unidade: 'BG5M', quantidade: '10' },
    { nota_chave: 'e', descricao: 'HERBICIDA', cfop: '5102', unidade: 'LT', quantidade: '100' },
  ];
  const lancamentos = [
    { nfe_id: 11, item_id: 901, tipo_sistema: 'O', tipo_nome: 'Peças' },
    { nfe_id: 12, item_id: 902, tipo_sistema: 'I', tipo_nome: 'Adubo' },
    { nfe_id: 15, item_id: 905, tipo_sistema: 'I', tipo_nome: 'Herbicida' },
  ];
  const recebimentos = [
    { id: 1, item_id: 902, data: '2026-10-02', doc_recebimento: 'romaneio 77', quantidade: '51' }, // pelo item da despesa, em t
    { id: 2, item_id: 999, data: '2026-10-02', doc_recebimento: '3', quantidade: '52240' },
    { id: 3, item_id: 999, data: '2026-10-02', doc_recebimento: '4', quantidade: '200' },
  ];
  const r = cruzarInsumos({ notas, itens, recebimentos, lancamentos });
  const sit = Object.fromEntries(r.linhas.map((l) => [l.numero, l.situacao]));
  assert.deepEqual(sit, { 1: 'nao_insumo', 2: 'ok', 3: 'ok', 4: 'unidade', 5: 'sem_recebimento' });
  assert.equal(r.linhas[1].escala, 'recebimento em t, nota em kg');
  assert.equal(r.linhas[4].despesa.insumo, true); // lançada como insumo e sem entrada: o alerta mais forte
  assert.equal(r.totais.pendentes, 1);
});

test('recebimento lançado pelo pedido: casa pela quantidade, depois pelo saldo do item do mesmo produto', () => {
  const nota = (chave, numero, prod, qtd, emissao = '2026-01-10') => [{ chave, numero, emissao, fornecedor: 'NORTOX SA', valor_total: '1' },
    { nota_chave: chave, descricao: prod, cfop: '5102', unidade: 'LT', quantidade: String(qtd) }];
  const ns = [nota('a', '10', 'SPARTAN IBC', 16000), nota('b', '11', 'SPARTAN IBC', 16000), nota('c', '12', 'SPARTAN IBC', 16000), nota('d', '13', 'CLORFENAPIR NORTOX', 1500), nota('e', '14', 'OUTRO', 777)];
  const recebimentos = [
    { id: 1, item_id: 5, lancamento_id: 50, doc_compra: '40222', insumo: 'Spartan', data: '2026-02-01', doc_recebimento: '40222', quantidade: '20000' },
    { id: 2, item_id: 6, lancamento_id: 50, doc_compra: '40222', insumo: 'Spartan', data: '2026-02-01', doc_recebimento: '40222', quantidade: '12000' },
    { id: 3, item_id: 7, lancamento_id: 51, doc_compra: '9', insumo: 'Trifluralina Nortox', data: '2026-02-01', doc_recebimento: 'EMPRESTIMO', quantidade: '1400' },
    { id: 4, item_id: 8, lancamento_id: 52, doc_compra: '8', insumo: 'Qualquer', data: '2026-01-20', doc_recebimento: 'ROMANEIO', quantidade: '777' },
  ];
  const r = cruzarInsumos({ notas: ns.map((x) => x[0]), itens: ns.map((x) => x[1]), recebimentos });
  const l = Object.fromEntries(r.linhas.map((x) => [x.numero, x]));
  assert.equal(l[14].situacao, 'pelo_pedido'); assert.equal(l[14].rastreio, 'quantidade'); // mesma quantidade exata
  assert.equal(l[10].recebido, 16000); assert.equal(l[10].rastreio, 'pedido');
  assert.equal(l[11].recebido, 16000); assert.equal(l[11].rastreio, 'pedido'); // 4000 do 1º item + 12000 do 2º
  assert.equal(l[12].situacao, 'sem_recebimento'); // o saldo acabou
  assert.equal(l[13].situacao, 'sem_recebimento'); // "NORTOX" é o fornecedor, não o produto
  assert.deepEqual(r.sem_nota.map((x) => x.id), [3]);
  assert.equal(r.totais.pendentes, 2);
  assert.equal(r.totais.pelo_pedido, 3);
});

test('parece insumo: alguma palavra do produto está no cadastro de insumos da SSCrop (sem as do nome do fornecedor)', () => {
  const cat = catalogoInsumos(['Cloreto de Potássio em Pó', 'Clorfenapir', 'Gransete Spartan']);
  assert.equal(pareceInsumo(['CLORETO DE POTASSIO STD'], 'Mosaic', cat), true);
  assert.equal(pareceInsumo(['JARRA PLASTICA 2L GRADUADA'], 'Jerley Candido', cat), false);
  assert.equal(pareceInsumo(['CLORFENAPIR NORTOX 2X10'], 'Nortox S/A', cat), true);
  assert.equal(pareceInsumo(['GRANSETE COPO'], 'L Sete', cat), false); // "GRANSETE" é marca, não produto
});
