'use strict';
/**
 * Lavoura › Romaneios de carregamento: regras (CPF, placa, CNH, pesos), leitura da CNH/CRLV pela IA (cliente falso)
 * e as rotas com PGlite em memória (não toca no banco do dev). Dados de teste fictícios.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../server/romaneios/regras');
const OCR = require('../server/romaneios/ocr');

const CPF = '52998224725'; // CPF de exemplo (válido no dígito, fictício)

test('romaneios: regras de CPF, placa, CNH, número e pesos', () => {
  assert.equal(R.cpfValido(CPF), true);
  assert.equal(R.cpfValido('52998224724'), false);
  assert.equal(R.cpfValido('11111111111'), false);
  assert.equal(R.cpfFmt(CPF), '529.982.247-25');
  assert.equal(R.placaLimpa('abc-1d23'), 'ABC1D23');
  assert.equal(R.placaValida('ABC1D23'), true);
  assert.equal(R.placaValida('ABC1234'), true);
  assert.equal(R.placaValida('AB1234'), false);
  assert.equal(R.cnhValida('12345678901'), true);
  assert.equal(R.cnhValida('1234'), false);
  assert.equal(R.numeroFmt(12), 'RC-00012');
  const { erros } = R.validarRomaneio({ fazenda_id: 1, safra_id: 2, talhao_id: 3, motorista_nome: 'JO', motorista_cpf: '123', motorista_cnh: '', placa: 'X' });
  assert.equal(erros.length, 4);
  // vazio → cheio (carrega na lavoura) e cheio → vazio (descarrega): o maior é o bruto
  assert.deepEqual(R.calcularPesos([{ peso: 15000 }, { peso: 52000 }]), { bruto: 52000, tara: 15000, liquido: 37000, sequencia: 'vazio_cheio', completo: true, pesagens: 2 });
  assert.equal(R.calcularPesos([{ peso: 52000 }, { peso: 15000 }]).sequencia, 'cheio_vazio');
  assert.equal(R.calcularPesos([{ peso: 52000 }, { peso: 15000 }]).liquido, 37000);
  assert.equal(R.calcularPesos([{ peso: 52000 }]).completo, false);
});

test('romaneios: leitura da CNH e do CRLV (o que vier com erro fica para preencher)', async () => {
  const falso = (json, stop = 'end_turn') => ({ beta: { messages: { create: async (p) => {
    assert.equal(p.model, 'claude-opus-5-5');
    assert.equal(p.messages[0].content[0].type, 'image');
    return { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify(json) }] };
  } } } });
  let r = await OCR.lerDocumento('cnh', 'AAAA', 'image/jpeg', { cliente: falso({ documento: 'cnh', nome: 'joão da silva', cpf: '529.982.247-25', numero_registro: '1234', categoria: 'ae', validade: '2020-01-01' }) });
  assert.equal(r.campos.motorista_nome, 'JOÃO DA SILVA');
  assert.equal(r.campos.motorista_cpf, CPF);
  assert.equal(r.campos.motorista_cnh, null);
  assert.equal(r.campos.motorista_cnh_categoria, 'AE');
  assert.equal(r.campos.vencida, true);
  assert.deepEqual(r.faltando, ['nº da CNH (lido com erro)']);
  r = await OCR.lerDocumento('crlv', 'AAAA', 'image/png', { cliente: falso({ documento: 'crlv', placa: 'abc1d23', marca_modelo: 'volvo/fh 540', ano_fabricacao: 2020, ano_modelo: 2021, cor: 'branca', renavam: '0012', chassi: null, especie_tipo: null, municipio: null, uf: 'mt' }) });
  assert.equal(r.campos.placa, 'ABC1D23');
  assert.equal(r.campos.veiculo_marca_modelo, 'VOLVO/FH 540');
  assert.deepEqual(r.campos.veiculo_dados, { ano_fabricacao: 2020, ano_modelo: 2021, cor: 'BRANCA', renavam: '0012', uf: 'MT' });
  assert.deepEqual(r.faltando, []);
  r = await OCR.lerDocumento('cnh', 'AAAA', 'image/jpeg', { cliente: falso({ documento: 'outro', nome: null, cpf: null, numero_registro: null, categoria: null, validade: null }) });
  assert.equal(r.outro_documento, true);
  await assert.rejects(OCR.lerDocumento('cnh', 'AAAA', 'image/jpeg', { cliente: falso({}, 'refusal') }), /Preencha os campos à mão/);
  await assert.rejects(OCR.lerDocumento('cnh', 'AAAA', 'application/pdf', { cliente: falso({}) }), /foto/);
});

test('romaneios pela rota: emite com número por fazenda, variedade do plantio, fotos, correção com motivo, cancelar e permissões', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { rotasRomaneios } = require('../server/rotas/romaneios');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  await db.exec(`INSERT INTO sscrop_pontos_estoque (id, nome, usado_em, proprio, ativo) VALUES (1, 'Armazém A', 'P', 1, 1);
    INSERT INTO sscrop_fazendas (id, nome, padrao) VALUES (1, 'FAZ A', 1), (2, 'FAZ B', 0);
    INSERT INTO sscrop_safras (id, nome, data_inicial, data_final) VALUES (10, '26/27', '2026-07-01', '2027-06-30');
    INSERT INTO sscrop_culturas (id, nome) VALUES (5, 'Soja');
    INSERT INTO sscrop_cultivos (id, fazenda_id, safra_id, cultura_id, apelido, ativo) VALUES (100, 1, 10, 5, 'Soja A', 1), (200, 2, 10, 5, 'Soja B', 1);
    INSERT INTO sscrop_talhoes (id, cultivo_id, nome, area) VALUES (1001, 100, 'T01', 50), (1002, 100, 'T02', 40), (2001, 200, 'B01', 30);
    INSERT INTO sscrop_plantios (chave, talhao_id, cultivo_id, safra_id, fazenda_id, cultura_id, variedade, area_aplicada) VALUES
      ('a', 1001, 100, 10, 1, 5, 'TMG 7063', 30), ('b', 1001, 100, 10, 1, 5, 'BRS 1003', 20), ('c', 1002, 100, 10, 1, 5, 'NEO 750', 40)`);
  const rotas = {};
  const reg = (m) => (p, h) => { rotas[`${m} ${p}`] = h; };
  const permissoes = { ver: true, incluir: true, editar: true, excluir: true };
  let lidas = 0;
  rotasRomaneios({ get: reg('GET'), post: reg('POST') }, {
    query, dialeto: 'postgres', rota: (fn) => fn, podeRomaneio: (u, a) => permissoes[a],
    iaConfigurada: () => true, lerDocumento: async (tipo) => { lidas += 1; return { campos: { tipo }, faltando: [] }; },
  });
  const chamar = async (nome, { params = {}, body = {}, query: qs = {} } = {}) => {
    let st = 200; let out;
    const res = { status(x) { st = x; return this; }, json(x) { out = x; return this; }, set() { return this; }, type() { return this; }, send(x) { out = x; return this; } };
    await rotas[nome]({ params, body, query: qs, sscropUsuario: { id: 7, nome: 'Emissor' } }, res);
    return { st, out };
  };

  let r = await chamar('GET /romaneios/opcoes');
  assert.deepEqual(r.out.padrao, { fazenda_id: 1, safra_id: 10 });
  r = await chamar('GET /romaneios/talhoes', { query: { fazenda_id: '1', safra_id: '10' } });
  assert.deepEqual(r.out.talhoes.map((t) => [t.nome, t.variedade, t.variedades.length]), [['T01', 'TMG 7063', 2], ['T02', 'NEO 750', 1]]);
  assert.deepEqual(r.out.culturas, [{ id: 5, nome: 'Soja', talhoes: 2, area_plantada: 90 }]);
  assert.equal(r.out.cultura_padrao, 5); // a que já está plantada

  r = await chamar('POST /romaneios/documentos', { body: { tipo: 'cnh', mime: 'image/jpeg', conteudo: 'data:image/jpeg;base64,AAAA' } });
  assert.equal(r.st, 200);
  assert.equal(lidas, 1);
  const foto = r.out.id;
  assert.equal((await chamar('POST /romaneios/documentos', { body: { tipo: 'rg', mime: 'image/jpeg', conteudo: 'AAAA' } })).st, 400);

  const base = { fazenda_id: 1, safra_id: 10, talhao_id: 1001, motorista_nome: 'Motorista Teste', motorista_cpf: '529.982.247-25', motorista_cnh: '12345678901', placa: 'abc-1d23', peso_inicial: '15.320', ticket_inicial: 'T-881' };
  // sem a pesagem inicial não emite
  r = await chamar('POST /romaneios', { body: { ...base, peso_inicial: '' } });
  assert.equal(r.st, 400);
  assert.match(r.out.error, /peso inicial/);
  assert.equal((await chamar('POST /romaneios', { body: { ...base, peso_inicial: '120' } })).st, 400);
  r = await chamar('POST /romaneios', { body: { ...base, talhao_id: 2001 } });
  assert.equal(r.st, 400); // talhão de outra fazenda
  r = await chamar('POST /romaneios', { body: { ...base, variedade: 'BRS 1003', documentos: [foto] } });
  assert.equal(r.st, 200);
  const rc1 = r.out.romaneio;
  assert.equal(rc1.numero_fmt, 'RC-00001');
  assert.equal(rc1.variedade, 'BRS 1003'); // escolhida entre as do talhão
  assert.equal(rc1.placa, 'ABC1D23');
  assert.equal(rc1.motorista_cpf_fmt, '529.982.247-25');
  assert.deepEqual(rc1.pesos, { bruto: null, tara: null, liquido: null, sequencia: null, completo: false, pesagens: 1 });
  r = await chamar('POST /romaneios', { body: { ...base, variedade: 'INVENTADA' } });
  assert.equal(r.out.romaneio.numero, 2);
  assert.equal(r.out.romaneio.variedade, 'TMG 7063'); // fora da lista: a de maior área
  r = await chamar('POST /romaneios', { body: { ...base, fazenda_id: 2, talhao_id: 2001 } });
  assert.equal(r.out.romaneio.numero, 1); // numeração da outra fazenda começa no 1

  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  assert.deepEqual(r.out.documentos.map((d) => d.tipo), ['cnh']);
  assert.equal(r.out.historico[0].acao, 'emitido');
  assert.equal(JSON.stringify(r.out.historico).includes(base.motorista_cpf.replace(/\D/g, '')), false); // CPF fora do histórico
  // a foto já ligada não entra em outro romaneio
  r = await chamar('POST /romaneios', { body: { ...base, documentos: [foto] } });
  assert.equal((await chamar('GET /romaneios/:id', { params: { id: r.out.romaneio.id } })).out.documentos.length, 0);

  assert.equal((await chamar('GET /romaneios', { query: { busca: 'rc-1' } })).out.romaneios.length, 2); // nº 1 das duas fazendas
  assert.equal((await chamar('GET /romaneios', { query: { busca: 'abc1d' } })).out.romaneios.length, 4);
  assert.equal((await chamar('GET /romaneios', { query: { busca: 'b01' } })).out.romaneios.length, 1);

  // apontamento do campo: talhão efetivo de outra fazenda não; da mesma, a variedade efetiva vem do plantio
  r = await chamar('POST /romaneios/:id/alterar', { params: { id: rc1.id }, body: { talhao_efetivo_id: 2001 } });
  assert.equal(r.st, 400);
  r = await chamar('POST /romaneios/:id/alterar', { params: { id: rc1.id }, body: { talhao_efetivo_id: 1002 } });
  assert.equal(r.out.romaneio.talhao_efetivo, 'T02');
  assert.equal(r.out.romaneio.variedade_efetiva, 'NEO 750');
  assert.equal(r.out.romaneio.talhao, 'T01'); // o previsto não muda
  // correção do motorista: exige motivo e guarda o original
  r = await chamar('POST /romaneios/:id/alterar', { params: { id: rc1.id }, body: { placa: 'XYZ9876' } });
  assert.equal(r.st, 400);
  r = await chamar('POST /romaneios/:id/alterar', { params: { id: rc1.id }, body: { placa: 'XYZ9876', motivo: 'placa lida errada' } });
  assert.equal(r.out.romaneio.placa, 'XYZ9876');
  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  const corr = r.out.historico.find((h) => h.motivo === 'placa lida errada');
  assert.deepEqual(corr.detalhe, [{ campo: 'placa', antes: 'ABC1D23', depois: 'XYZ9876' }]);

  // pesagem final (cheio → vazio): líquido = maior − menor
  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  assert.deepEqual(r.out.pesagens.map((p) => [p.peso, p.ticket]), [[15320, 'T-881']]);
  assert.equal((await chamar('POST /romaneios/:id/pesagens', { params: { id: rc1.id }, body: { peso: '15320' } })).st, 400); // igual à outra
  r = await chamar('POST /romaneios/:id/pesagens', { params: { id: rc1.id }, body: { destino_tipo: 'armazem', destino_id: '1', peso: '52.140', ticket: 'T-902' } });
  assert.deepEqual(r.out.romaneio.pesos, { bruto: 52140, tara: 15320, liquido: 36820, sequencia: 'vazio_cheio', completo: true, pesagens: 2 });
  assert.equal((await chamar('POST /romaneios/:id/pesagens', { params: { id: rc1.id }, body: { peso: '30000' } })).st, 400); // já tem duas
  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  const errada = r.out.pesagens[1];
  assert.equal((await chamar('POST /romaneios/:id/pesagens/:pesagem/remover', { params: { id: rc1.id, pesagem: errada.id }, body: {} })).st, 400); // sem motivo
  await chamar('POST /romaneios/:id/pesagens/:pesagem/remover', { params: { id: rc1.id, pesagem: errada.id }, body: { motivo: 'ticket trocado' } });
  r = await chamar('POST /romaneios/:id/pesagens', { params: { id: rc1.id }, body: { destino_tipo: 'armazem', destino_id: '1', peso: '51900' } });
  assert.equal(r.out.romaneio.pesos.liquido, 36580);
  assert.equal((await chamar('GET /romaneios', { query: { busca: 'xyz' } })).out.romaneios[0].pesos.liquido, 36580);
  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  assert.ok(r.out.historico.some((h) => h.acao === 'pesagem_removida' && h.motivo === 'ticket trocado' && h.detalhe.peso === 52140));

  // remover a foto do romaneio: apaga e fica no histórico; anexar outra
  const fotoRc = r.out.documentos[0].id;
  await chamar('POST /romaneios/documentos/:id/remover', { params: { id: fotoRc }, body: {} });
  r = await chamar('GET /romaneios/:id', { params: { id: rc1.id } });
  assert.equal(r.out.documentos.length, 0);
  assert.ok(r.out.historico.some((h) => h.acao === 'documento_removido'));
  assert.equal((await query('SELECT COUNT(*)::int AS n FROM lav_romaneio_documentos WHERE id = $1', [fotoRc]))[0].n, 0);
  const outra = (await chamar('POST /romaneios/documentos', { body: { tipo: 'crlv', mime: 'image/jpeg', conteudo: 'AAAA' } })).out.id;
  await chamar('POST /romaneios/:id/documentos', { params: { id: rc1.id }, body: { documento_id: outra } });
  assert.deepEqual((await chamar('GET /romaneios/:id', { params: { id: rc1.id } })).out.documentos.map((d) => d.tipo), ['crlv']);
  // foto solta (antes de emitir) também sai
  const solta = (await chamar('POST /romaneios/documentos', { body: { tipo: 'cnh', mime: 'image/jpeg', conteudo: 'AAAA' } })).out.id;
  assert.equal((await chamar('POST /romaneios/documentos/:id/remover', { params: { id: solta }, body: {} })).out.ok, true);

  r = await chamar('GET /romaneios/:id/imprimir', { params: { id: rc1.id } });
  assert.match(r.out, /36\.580 kg/);
  assert.match(r.out, /RC-00001/);
  assert.match(r.out, /T02/);

  assert.equal((await chamar('POST /romaneios/:id/cancelar', { params: { id: rc1.id }, body: { motivo: 'x' } })).st, 400);
  r = await chamar('POST /romaneios/:id/cancelar', { params: { id: rc1.id }, body: { motivo: 'emitido em dobro' } });
  assert.equal(r.out.romaneio.situacao, 'cancelado');
  assert.equal((await chamar('POST /romaneios/:id/alterar', { params: { id: rc1.id }, body: { observacao: 'x' } })).st, 400);
  assert.match((await chamar('GET /romaneios/:id/imprimir', { params: { id: rc1.id } })).out, /CANCELADO/);

  // permissões
  permissoes.excluir = false;
  permissoes.incluir = false;
  assert.equal((await chamar('POST /romaneios', { body: base })).st, 403);
  assert.equal((await chamar('POST /romaneios/documentos', { body: { tipo: 'cnh', mime: 'image/jpeg', conteudo: 'AAAA' } })).st, 403);
  assert.deepEqual((await chamar('GET /romaneios/opcoes')).out.pode, { ver: true, incluir: false, editar: true, excluir: false });
  permissoes.ver = false;
  assert.equal((await chamar('GET /romaneios')).st, 403);
  assert.equal((await chamar('GET /romaneios/documentos/:id', { params: { id: foto } })).st, 403);
  permissoes.ver = true; permissoes.editar = false;
  assert.equal((await chamar('POST /romaneios/documentos/:id/remover', { params: { id: outra }, body: {} })).st, 403);
  await db.close();
});

test('romaneios: variedade pelo nome do talhão (Pivô 01 IPRO OLIMPO), cadastro de caminhões e transportadoras, folha com 2 vias', async () => {
  const R = require('../server/romaneios/regras');
  assert.equal(R.variedadeDoTalhao('Pivô 01 IPRO OLIMPO'), 'IPRO OLIMPO');
  assert.equal(R.variedadeDoTalhao('Pivô 06 CZ 47B91'), 'CZ 47B91');
  assert.equal(R.variedadeDoTalhao('T01'), null);
  assert.equal(R.cnpjValido('11.222.333/0001-81'), true);
  assert.equal(R.cnpjValido('11.222.333/0001-82'), false);
  const { PGlite } = await import('@electric-sql/pglite');
  const { rotasRomaneios } = require('../server/rotas/romaneios');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  // o plantio traz a cobertura (milheto) na mesma cultura: a variedade é a do nome do talhão
  await db.exec(`INSERT INTO sscrop_pontos_estoque (id, nome, usado_em, proprio, ativo) VALUES (1, 'Armazém A', 'P', 1, 1);
    INSERT INTO sscrop_fazendas (id, nome, padrao) VALUES (1, 'FAZ A', 1);
    INSERT INTO sscrop_safras (id, nome, data_inicial, data_final) VALUES (10, '26/27', '2026-07-01', '2027-06-30');
    INSERT INTO sscrop_culturas (id, nome) VALUES (5, 'Soja');
    INSERT INTO sscrop_cultivos (id, fazenda_id, safra_id, cultura_id, apelido, ativo) VALUES (100, 1, 10, 5, 'Soja A', 1);
    INSERT INTO sscrop_talhoes (id, cultivo_id, nome, area) VALUES (1001, 100, 'Pivô 01 IPRO OLIMPO', 50), (1002, 100, 'Pivô 02 IPRO OLIMPO', 40), (1003, 100, 'Sequeiro', 40);
    INSERT INTO sscrop_plantios (chave, talhao_id, cultivo_id, safra_id, fazenda_id, cultura_id, variedade, area_aplicada) VALUES
      ('a', 1001, 100, 10, 1, 5, 'Milheto', 50), ('b', 1003, 100, 10, 1, 5, 'NEO 750', 40)`);
  const rotas = {};
  const reg = (m) => (p, h) => { rotas[`${m} ${p}`] = h; };
  const permissoes = { ver: true, incluir: true, editar: true, excluir: true };
  rotasRomaneios({ get: reg('GET'), post: reg('POST') }, { query, dialeto: 'postgres', rota: (fn) => fn, podeRomaneio: (u, a) => permissoes[a], iaConfigurada: () => false });
  const chamar = async (nome, { params = {}, body = {}, query: qs = {} } = {}) => {
    let st = 200; let out;
    const res = { status(x) { st = x; return this; }, json(x) { out = x; return this; }, set() { return this; }, type() { return this; }, send(x) { out = x; return this; } };
    await rotas[nome]({ params, body, query: qs, sscropUsuario: { id: 7, nome: 'Emissor' } }, res);
    return { st, out };
  };
  let r = await chamar('GET /romaneios/talhoes', { query: { fazenda_id: '1', safra_id: '10' } });
  assert.deepEqual(r.out.talhoes.map((t) => [t.nome, t.variedade]), [['Pivô 01 IPRO OLIMPO', 'IPRO OLIMPO'], ['Pivô 02 IPRO OLIMPO', 'IPRO OLIMPO'], ['Sequeiro', 'NEO 750']]);

  // cadastro
  assert.equal((await chamar('POST /romaneios/transportadoras', { body: { nome: 'X', documento: '11222333000182' } })).st, 400);
  const tr = (await chamar('POST /romaneios/transportadoras', { body: { nome: 'Transp Teste', documento: '11.222.333/0001-81', telefone: '77 99999-0000' } })).out.transportadora;
  assert.deepEqual([tr.nome, tr.documento_fmt, tr.ativo], ['TRANSP TESTE', '11.222.333/0001-81', true]);
  assert.equal((await chamar('POST /romaneios/caminhoes', { body: { placa: 'ABC1234', placas_reboque: 'XX1' } })).st, 400);
  let cam = (await chamar('POST /romaneios/caminhoes', { body: { placa: 'abc-1234', placas_reboque: 'def1g23 ghi4567', marca_modelo: 'volvo fh', ano: '2021', transportadora_id: tr.id } })).out.caminhao;
  assert.deepEqual([cam.placa_fmt, cam.placas_reboque, cam.marca_modelo, cam.transportadora], ['ABC-1234', 'DEF1G23, GHI4567', 'VOLVO FH', 'TRANSP TESTE']);
  assert.match((await chamar('POST /romaneios/caminhoes', { body: { placa: 'ABC1234' } })).out.error, /já está cadastrada/);
  cam = (await chamar('POST /romaneios/caminhoes', { body: { ...cam, cor: 'branca' } })).out.caminhao;
  assert.equal(cam.cor, 'BRANCA');
  assert.equal((await chamar('GET /romaneios/caminhoes/placa/:placa', { params: { placa: 'abc-1234' } })).out.caminhao.id, cam.id);
  permissoes.editar = false;
  assert.equal((await chamar('POST /romaneios/caminhoes', { body: { ...cam, cor: 'azul' } })).st, 403);
  permissoes.editar = true;

  // emissão: o caminhão do cadastro traz a transportadora; placa nova entra no cadastro
  const base = { fazenda_id: 1, safra_id: 10, talhao_id: 1001, motorista_nome: 'Motorista Teste', motorista_cpf: '529.982.247-25', motorista_cnh: '12345678901', peso_inicial: '15000', ticket_inicial: '1224' };
  r = await chamar('POST /romaneios', { body: { ...base, placa: 'ABC1234' } });
  assert.deepEqual([r.out.romaneio.variedade, r.out.romaneio.transportadora], ['IPRO OLIMPO', 'TRANSP TESTE']);
  const rc = r.out.romaneio;
  r = await chamar('POST /romaneios', { body: { ...base, placa: 'QWE1A23', veiculo_marca_modelo: 'Scania R450', veiculo_dados: { ano_fabricacao: '2019', cor: 'VERMELHA' } } });
  assert.equal(r.out.romaneio.transportadora, null);
  assert.deepEqual((await chamar('GET /romaneios/caminhoes')).out.caminhoes.map((c) => [c.placa, c.marca_modelo, c.ano, c.cor]), [['ABC1234', 'VOLVO FH', '2021', 'BRANCA'], ['QWE1A23', 'SCANIA R450', '2019', 'VERMELHA']]);

  // o caminhão que entrou pelo romaneio é vinculado depois: o romaneio dele sem transportadora passa a ter, com histórico
  const qwe = (await chamar('GET /romaneios/caminhoes')).out.caminhoes.find((c) => c.placa === 'QWE1A23');
  const rc2 = r.out.romaneio;
  r = await chamar('POST /romaneios/caminhoes', { body: { ...qwe, transportadora_id: tr.id } });
  assert.equal(r.out.romaneios_vinculados, 1);
  const d2 = (await chamar('GET /romaneios/:id', { params: { id: rc2.id } })).out;
  assert.equal(d2.romaneio.transportadora, 'TRANSP TESTE');
  assert.ok(d2.historico.some((h) => /vinculada ao caminhão/.test(h.motivo || '')));
  // romaneio emitido antes do cadastro: o caminhão aparece na lista
  await db.exec("DELETE FROM lav_caminhoes WHERE placa = 'QWE1A23'");
  assert.ok((await chamar('GET /romaneios/caminhoes')).out.caminhoes.some((c) => c.placa === 'QWE1A23' && c.transportadora_id === tr.id));

  // apontamento "não mudou": o efetivo é o previsto; a folha sai com o Não marcado, 2 vias e as 3 assinaturas
  // com 1 pesagem só, a folha leva a pergunta para o campo marcar
  assert.match((await chamar('GET /romaneios/:id/imprimir', { params: { id: rc.id } })).out, /Teve mudança de talhão ou de variedade\?/);
  await chamar('POST /romaneios/:id/pesagens', { params: { id: rc.id }, body: { destino_tipo: 'armazem', destino_id: '1', peso: '52000', ticket: '1224', pesado_em: new Date().toISOString() } });
  r = await chamar('POST /romaneios/:id/alterar', { params: { id: rc.id }, body: { talhao_efetivo_id: 1001, variedade_efetiva: '' } });
  assert.deepEqual([r.out.romaneio.talhao, r.out.romaneio.talhao_efetivo, r.out.romaneio.variedade_efetiva], ['Pivô 01', 'Pivô 01', null]);
  const folha = (await chamar('GET /romaneios/:id/imprimir', { params: { id: rc.id } })).out;
  assert.equal((folha.match(/class="via"/g) || []).length, 2);
  assert.match(folha, /1ª via/); assert.match(folha, /2ª via/);
  // com as 2 pesagens o carregamento já está confirmado: sai o resultado, sem a pergunta
  assert.doesNotMatch(folha, /Teve mudança/);
  assert.doesNotMatch(folha, /Carregamento<|Talhão carregado|Talhão previsto/);
  assert.equal(folha.split('<b>Talhão</b><span>Pivô 01</span>').length - 1, 2);
  assert.doesNotMatch(folha, /carregou o previsto|Apontamento do campo/); // registro interno: não vai na folha
  assert.equal((folha.match(/37\.000 kg/g) || []).length, 2); // o líquido, uma vez em cada via
  assert.equal((folha.match(/>1224</g) || []).length, 2); // o ticket, uma vez em cada via
  for (const a of ['Balança', 'Responsável do campo', 'Motorista · MOTORISTA TESTE']) assert.equal(folha.split(a).length - 1, 2);
  assert.match(folha, /TRANSP TESTE/);
  assert.doesNotMatch(folha, /window\.print\(\)\},/); // não abre a impressão sozinho
  assert.match(folha, /Baixar PDF/);
  const pdf = await new Promise((resolve) => {
    let st = 200; const cab = {};
    const res = { status(x) { st = x; return this; }, set(k, v) { cab[k] = v; return this; }, send(b) { resolve({ st, cab, b }); return this; }, json(x) { resolve({ st, x }); return this; } };
    rotas['GET /romaneios/:id/pdf']({ params: { id: rc.id }, sscropUsuario: { id: 7, nome: 'Emissor' } }, res);
  });
  assert.equal(pdf.cab['Content-Type'], 'application/pdf');
  assert.match(pdf.cab['Content-Disposition'], /RC-00001\.pdf/);
  assert.equal(pdf.b.subarray(0, 5).toString(), '%PDF-');
  assert.doesNotMatch(folha, /Pivô 01 IPRO/); // o talhão sai só "Pivô 01"; a variedade vai no campo dela
  assert.equal(R.talhaoCurto('Pivô 15 SS NEO 690'), 'Pivô 15');
  await db.close();
});

test('romaneios: chegada pelo celular (caminhão primeiro; último motorista ou CNH) vira fila; o romaneio emitido no computador fecha a chegada', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { rotasRomaneios } = require('../server/rotas/romaneios');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  await db.exec(`INSERT INTO sscrop_fazendas (id, nome, padrao) VALUES (1, 'FAZ A', 1);
    INSERT INTO sscrop_safras (id, nome, data_inicial, data_final) VALUES (10, '26/27', '2026-07-01', '2027-06-30');
    INSERT INTO sscrop_culturas (id, nome) VALUES (5, 'Soja');
    INSERT INTO sscrop_cultivos (id, fazenda_id, safra_id, cultura_id, apelido, ativo) VALUES (100, 1, 10, 5, 'Soja A', 1);
    INSERT INTO sscrop_talhoes (id, cultivo_id, nome, area) VALUES (1001, 100, 'Pivô 01 IPRO OLIMPO', 50)`);
  const rotas = {};
  const reg = (m) => (p, h) => { rotas[`${m} ${p}`] = h; };
  rotasRomaneios({ get: reg('GET'), post: reg('POST') }, { query, dialeto: 'postgres', rota: (fn) => fn, podeRomaneio: () => true, iaConfigurada: () => false });
  const chamar = async (nome, { params = {}, body = {} } = {}) => {
    let st = 200; let out;
    const res = { status(x) { st = x; return this; }, json(x) { out = x; return this; }, set() { return this; }, type() { return this; }, send(x) { out = x; return this; } };
    await rotas[nome]({ params, body, query: {}, sscropUsuario: { id: 7, nome: 'Balança' } }, res);
    return { st, out };
  };
  const foto = async (tipo) => (await chamar('POST /romaneios/documentos', { body: { tipo, mime: 'image/jpeg', conteudo: 'AAAA' } })).out.id;
  const cnh = await foto('cnh');
  const crlv = await foto('crlv');
  // a placa é obrigatória; caminhão fora do cadastro precisa do CRLV; sem romaneio antes, precisa da CNH; cada foto no seu lugar
  assert.equal((await chamar('POST /romaneios/chegadas', { body: { cnh, crlv } })).st, 400);
  assert.match((await chamar('POST /romaneios/chegadas', { body: { placa: 'ABC1234', cnh } })).out.error, /fora do cadastro/);
  assert.match((await chamar('POST /romaneios/chegadas', { body: { placa: 'ABC1234', crlv } })).out.error, /CNH/);
  assert.equal((await chamar('POST /romaneios/chegadas', { body: { placa: 'ABC1234', cnh: crlv, crlv: cnh } })).st, 400);
  let r0 = await chamar('GET /romaneios/caminhoes/placa/:placa', { params: { placa: 'ABC1234' } });
  assert.deepEqual([r0.out.caminhao, r0.out.ultimo_motorista], [null, null]);
  const ch = (await chamar('POST /romaneios/chegadas', { body: { placa: 'abc-1234', cnh, crlv } })).out.chegada;
  let fila = (await chamar('GET /romaneios/chegadas')).out.chegadas;
  assert.deepEqual(fila.map((c) => [c.id, c.cnh.id, c.crlv.id, c.placa_fmt, c.motorista_origem, c.enviado_por_nome]), [[ch.id, cnh, crlv, 'ABC-1234', 'cnh', 'Balança']]);

  // as fotos da chegada não são apagadas como soltas (mais de 2 dias)
  await db.query("UPDATE lav_romaneio_documentos SET enviado_em = '2020-01-01T00:00:00.000Z'");
  const descartavel = await foto('cnh');
  assert.equal((await db.query('SELECT id FROM lav_romaneio_documentos')).rows.length, 3);

  // no computador: emite a partir da chegada; as fotos entram no romaneio e a chegada sai da fila
  const r = await chamar('POST /romaneios', { body: { fazenda_id: 1, safra_id: 10, talhao_id: 1001, motorista_nome: 'Motorista Teste', motorista_cpf: CPF, motorista_cnh: '12345678901',
    placa: 'ABC1234', peso_inicial: '15000', documentos: [cnh, crlv], chegada_id: ch.id } });
  assert.equal(r.st, 200);
  const det = (await chamar('GET /romaneios/:id', { params: { id: r.out.romaneio.id } })).out;
  assert.deepEqual(det.documentos.map((d) => d.tipo).sort(), ['cnh', 'crlv']);
  assert.equal((await chamar('GET /romaneios/chegadas')).out.chegadas.length, 0);
  assert.equal((await db.query('SELECT romaneio_id FROM lav_romaneio_chegadas WHERE id = $1', [ch.id])).rows[0].romaneio_id, r.out.romaneio.id);

  // o caminhão voltou: a placa traz o cadastro e o último motorista; "é ele" vai sem foto nenhuma
  r0 = await chamar('GET /romaneios/caminhoes/placa/:placa', { params: { placa: 'ABC1234' } });
  assert.equal(r0.out.caminhao.placa_fmt, 'ABC-1234');
  assert.deepEqual([r0.out.ultimo_motorista.nome, r0.out.ultimo_motorista.cpf_fmt], ['MOTORISTA TESTE', '529.982.247-25']);
  const volta = (await chamar('POST /romaneios/chegadas', { body: { placa: 'ABC1234' } })).out.chegada;
  fila = (await chamar('GET /romaneios/chegadas')).out.chegadas;
  assert.deepEqual(fila.map((c) => [c.id, c.cnh, c.crlv, c.motorista_nome, c.motorista_cpf, c.motorista_origem]), [[volta.id, null, null, 'MOTORISTA TESTE', CPF, 'ultimo']]);
  await chamar('POST /romaneios/chegadas/:id/descartar', { params: { id: volta.id } });

  // descartar: some da fila e apaga as fotos soltas
  const outra = (await chamar('POST /romaneios/chegadas', { body: { placa: 'XYZ9A87', cnh: descartavel, crlv: await foto('crlv') } })).out.chegada;
  assert.equal((await chamar('POST /romaneios/chegadas/:id/descartar', { params: { id: outra.id } })).st, 200);
  assert.equal((await chamar('POST /romaneios/chegadas/:id/descartar', { params: { id: outra.id } })).st, 404);
  fila = (await chamar('GET /romaneios/chegadas')).out.chegadas;
  assert.equal(fila.length, 0);
  assert.equal((await db.query('SELECT id FROM lav_romaneio_documentos WHERE romaneio_id IS NULL')).rows.length, 0);
});

test('romaneios: destino na pesagem de saída (armazém da fazenda ou contrato liberado); sem destino fica "aguarda destino"', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { rotasRomaneios } = require('../server/rotas/romaneios');
  const { criarRepo } = require('../server/repo');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params = []) => (await db.query(sql, params)).rows;
  await db.exec(`INSERT INTO sscrop_fazendas (id, nome, padrao) VALUES (1, 'FAZ A', 1), (2, 'FAZ B', 0);
    INSERT INTO sscrop_safras (id, nome, data_inicial, data_final) VALUES (10, '26/27', '2026-07-01', '2027-06-30');
    INSERT INTO sscrop_culturas (id, nome) VALUES (5, 'Soja');
    INSERT INTO sscrop_cultivos (id, fazenda_id, safra_id, cultura_id, apelido, ativo) VALUES (100, 1, 10, 5, 'Soja A', 1);
    INSERT INTO sscrop_talhoes (id, cultivo_id, nome, area) VALUES (1001, 100, 'Pivô 01 IPRO OLIMPO', 50);
    INSERT INTO sscrop_pontos_estoque (id, nome, usado_em, proprio, ativo) VALUES (1, 'Armazém A', 'P', 1, 1), (2, 'Armazém B', 'P', 1, 1), (3, 'Diesel', 'F', 1, 1), (4, 'Terceiro', 'P', 0, 1);
    INSERT INTO sscrop_contratos_venda (id, documento, cliente, produto, safra, finalizado) VALUES (50, 'CT-1', 'CLIENTE X', 'Soja', 'Safra 26/27', 0), (51, 'CT-2', 'CLIENTE Y', 'Soja', 'Safra 26/27', 0), (52, 'CT-3', 'CLIENTE Z', 'Soja', 'Safra 26/27', 1)`);
  const repoPortal = criarRepo({ query, dialeto: 'postgres' });
  const rotas = {};
  const reg = (m) => (p, h) => { rotas[`${m} ${p}`] = h; };
  const permissoes = { ver: true, incluir: true, editar: true, excluir: true };
  rotasRomaneios({ get: reg('GET'), post: reg('POST') }, { query, dialeto: 'postgres', rota: (fn) => fn, podeRomaneio: (u, a) => permissoes[a], iaConfigurada: () => false });
  const chamar = async (nome, { params = {}, body = {}, query: qs = {} } = {}) => {
    let st = 200; let out;
    const res = { status(x) { st = x; return this; }, json(x) { out = x; return this; }, set() { return this; }, type() { return this; }, send(x) { out = x; return this; } };
    await rotas[nome]({ params, body, query: qs, sscropUsuario: { id: 7, nome: 'Balança' } }, res);
    return { st, out };
  };
  // sem vínculo: todos os armazéns (P); nenhum contrato liberado
  let d = (await chamar('GET /romaneios/destinos', { query: { fazenda_id: '1' } })).out;
  assert.deepEqual([d.armazens.map((a) => a.nome), d.armazens_da_fazenda, d.contratos.length], [['Armazém A', 'Armazém B', 'Terceiro'], false, 0]);
  // vínculo ao ponto (Auditoria) e flag no contrato (Contratos); o finalizado não entra mesmo liberado
  await db.query("INSERT INTO sup_config (chave, valor) VALUES ('auditoria_pontos_fazenda', $1)", [JSON.stringify({ 1: '1', 2: '2', 3: '1' })]);
  await repoPortal.salvarContratoLiberado(50, true, { nome: 'Comercial' });
  await repoPortal.salvarContratoLiberado(52, true, { nome: 'Comercial' });
  await repoPortal.salvarContratoLiberado(51, true, { nome: 'Comercial' });
  await repoPortal.salvarContratoLiberado(51, false, { nome: 'Comercial' });
  assert.deepEqual([...(await repoPortal.contratosLiberados())].sort(), [50, 52]);
  d = (await chamar('GET /romaneios/destinos', { query: { fazenda_id: '1' } })).out;
  // da fazenda: os vinculados a ela e os de terceiro sem fazenda (atendem todas)
  assert.deepEqual([d.armazens.map((a) => a.nome), d.armazens_da_fazenda, d.contratos.map((c) => c.nome)], [['Armazém A', 'Terceiro'], true, ['CT-1 · CLIENTE X']]);
  // próprio ou terceiro apontado no portal vale no lugar do da SSCrop
  await repoPortal.salvarArmazensTipo({ 4: 'proprio', 2: 'terceiro' });
  d = (await chamar('GET /romaneios/destinos', { query: { fazenda_id: '1' } })).out;
  assert.deepEqual(d.armazens.map((a) => [a.nome, a.proprio]), [['Armazém A', true]]);
  await repoPortal.salvarArmazensTipo({});

  const rc = (await chamar('POST /romaneios', { body: { fazenda_id: 1, safra_id: 10, talhao_id: 1001, motorista_nome: 'Motorista Teste', motorista_cpf: CPF, motorista_cnh: '12345678901',
    placa: 'ABC1234', peso_inicial: '15000' } })).out.romaneio;
  // destino fora da lista: não salva
  assert.match((await chamar('POST /romaneios/:id/pesagens', { params: { id: rc.id }, body: { peso: '45000', destino_tipo: 'armazem', destino_id: '2' } })).out.error, /armazém/);
  assert.match((await chamar('POST /romaneios/:id/pesagens', { params: { id: rc.id }, body: { peso: '45000', destino_tipo: 'contrato', destino_id: '51' } })).out.error, /liberado/);
  // com o destino, na pesagem de saída
  let r = await chamar('POST /romaneios/:id/pesagens', { params: { id: rc.id }, body: { peso: '45000', destino_tipo: 'contrato', destino_id: '50' } });
  assert.equal(r.st, 200);
  let det = (await chamar('GET /romaneios/:id', { params: { id: rc.id } })).out;
  assert.deepEqual([det.romaneio.destino_tipo, det.romaneio.destino_id, det.romaneio.destino], ['contrato', '50', 'CT-1 · CLIENTE X']);
  assert.ok(det.historico.some((h) => h.motivo === 'Destino escolhido na pesagem de saída'));
  // trocar o salvo é com quem edita (fica no histórico); a folha mostra o destino
  permissoes.editar = false;
  assert.equal((await chamar('POST /romaneios/:id/destino', { params: { id: rc.id }, body: { destino_tipo: 'armazem', destino_id: '1' } })).st, 403);
  permissoes.editar = true;
  r = await chamar('POST /romaneios/:id/destino', { params: { id: rc.id }, body: { destino_tipo: 'armazem', destino_id: '1', motivo: 'Destino trocado' } });
  assert.equal(r.out.romaneio.destino, 'Armazém A');
  let folha = (await chamar('GET /romaneios/:id/imprimir', { params: { id: rc.id } })).out;
  assert.match(String(folha), /Destino · armazém/);

  // contrato ainda não liberado: a pesagem de saída é salva sem destino ("a definir" na folha); quem pesa define depois
  const rc2 = (await chamar('POST /romaneios', { body: { fazenda_id: 1, safra_id: 10, talhao_id: 1001, motorista_nome: 'Motorista Teste', motorista_cpf: CPF, motorista_cnh: '12345678901',
    placa: 'ABC1234', peso_inicial: '16000' } })).out.romaneio;
  r = await chamar('POST /romaneios/:id/pesagens', { params: { id: rc2.id }, body: { peso: '47000' } });
  assert.deepEqual([r.st, r.out.romaneio.pesos.completo, r.out.romaneio.destino_id], [200, true, null]);
  folha = (await chamar('GET /romaneios/:id/imprimir', { params: { id: rc2.id } })).out;
  assert.match(String(folha), /<b>Destino<\/b><span>a definir<\/span>/);
  await repoPortal.salvarContratoLiberado(51, true, { nome: 'Comercial' });
  permissoes.editar = false;
  r = await chamar('POST /romaneios/:id/destino', { params: { id: rc2.id }, body: { destino_tipo: 'contrato', destino_id: '51' } });
  assert.equal(r.out.romaneio.destino, 'CT-2 · CLIENTE Y');
  permissoes.editar = true;
  det = (await chamar('GET /romaneios/:id', { params: { id: rc2.id } })).out;
  assert.ok(det.historico.some((h) => h.motivo === 'Destino definido depois da pesagem de saída'));
});
