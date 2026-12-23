'use strict';
/**
 * Fluxo de compras (Suprimentos): regras puras (fluxo.js), planilha (xlsx.js) e o fluxo completo pelas rotas,
 * num banco PGlite em memória (não toca no banco do dev).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const F = require('../server/suprimentos/fluxo');
const { gerarXlsx, lerXlsx } = require('../server/suprimentos/xlsx');
const { rotasSuprimentos, lerRespostaCotacao, hashSenha, confereSenha } = require('../server/rotas/suprimentos');
const { lerCotacaoPdf } = require('../server/suprimentos/pdf');

/** PDF mínimo com texto nas posições dadas: [[x, y, 'texto']] (Helvetica, A4). Para testar a leitura da cotação em PDF. */
function pdfDeTexto(itens) {
  const esc = (t) => t.replace(/[()\\]/g, (c) => `\\${c}`);
  const conteudo = `BT /F1 9 Tf ${itens.map(([x, y, t]) => `1 0 0 1 ${x} ${y} Tm (${esc(t)}) Tj`).join(' ')} ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(conteudo)} >>\nstream\n${conteudo}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'];
  let out = '%PDF-1.4\n'; const pos = [];
  objs.forEach((o, k) => { pos.push(Buffer.byteLength(out)); out += `${k + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
/** Cotação no formato de um sistema de concessionária: item, material, qtd, unidade, denominação, remessa, preços. */
const COTACAO_PDF = [
  [45, 700, 'Condicoes de pgto: 28 dias apos a emissao da Nota'], [306, 690, 'Validade De 10.12.2026 ate 25.12.2026'], [45, 680, 'Frete: CIF'],
  [45, 441, 'Item'], [81, 441, 'Material'], [127, 441, 'Qtd.'], [189, 441, 'Denominacao'], [408, 441, 'Preco unitario'], [512, 441, 'Montante'],
  [45, 417, '000010'], [81, 417, '84465874'], [141, 417, '1'], [153, 417, 'UN'], [189, 417, 'SUPORTE DE ACO DO RESFRIAME'], [333, 417, 'IMEDIATO'], [437, 417, '171,67'], [523, 417, '171,67'],
  [45, 405, '000020'], [81, 405, '84037971'], [141, 405, '2'], [153, 405, 'UN'], [189, 405, 'PARAFUSO'], [333, 405, 'IMEDIATO'], [441, 405, '18,44'], [528, 405, '36,87'],
  [45, 393, '000030'], [81, 393, '86980549'], [141, 393, '3'], [153, 393, 'PC'], [189, 393, 'MOLA HELICOIDAL'], [333, 393, 'IMEDIATO'], [427, 393, '677,39'], [513, 393, '2.032,16'],
  [189, 381, 'CILINDRICA'],
  [45, 369, '000040'], [81, 369, '279492A1'], [141, 369, '1'], [153, 369, 'PEC'], [189, 369, 'INDICADOR DE RESTRICAO'], [427, 369, '6.800,00'], [513, 369, '6.800,00'],
  [45, 249, 'Total de itens'], [509, 249, '9.040,70'],
];

test('cotação em PDF: valores pelos títulos das colunas (desconto, líquido, preço final) e condições pelos rótulos', async () => {
  // concessionária: Quantidade | Unitario | Valor | Desconto | Valor líquido → o preço é o unitário e o desconto do item vai para o Desconto
  const ag = await lerCotacaoPdf(pdfDeTexto([
    [15, 760, 'DT.EMISSAO: 17/12/2026'], [300, 760, 'VALIDADE DO ORCAMENTO : 27/12/2026'],
    [15, 700, 'Codigo'], [90, 700, 'Item'], [338, 700, 'Quantidade'], [388, 700, 'Unitario'], [438, 700, 'Valor'], [488, 700, 'Desconto'], [538, 700, 'Valor liquido'],
    [15, 688, 'A70163'], [90, 688, 'Disco'], [344, 688, '37'], [400, 688, '199,66'], [444, 688, '7.387,51'], [504, 688, '369,38'], [549, 688, '7.018,13'],
    [90, 676, 'PDE - TOTAL PECAS'], [444, 676, '7.387,51'], [504, 676, '369,38'], [549, 676, '7.018,13'], // linha de total: não é item
    [15, 640, 'DESCONTO'], [127, 640, '369,38'], [15, 628, 'FRETE'], [130, 628, '150,00'],
    [15, 616, 'TOTAL DO ORCAMENTO'], [123, 616, '7.168,13'], [250, 616, 'Forma de pagamento: 015 = 28DD'],
  ]));
  assert.deepEqual(ag.itens.map((i) => [i.codigo, i.descricao, i.quantidade, Math.round(i.preco_unitario * 100) / 100, i.total]), [['A70163', 'Disco', 37, 199.66, 7387.42]]);
  assert.equal(ag.itens[0].desconto, 369.38);
  // o desconto do rodapé é o mesmo dos itens: entra uma vez só; o frete do rodapé entra
  assert.deepEqual([ag.condicoes.valor_desconto, ag.condicoes.valor_frete, ag.condicoes.condicao_pagamento, ag.condicoes.validade],
    [369.38, 150, '015 = 28DD', '2026-12-27']);
  // títulos grudados num pedaço só ("Vl.Unitário Vl.Desconto"), linha "VALOR TOTAL DOS PRODUTOS" não é item
  const pme = await lerCotacaoPdf(pdfDeTexto([
    [20, 720, 'Condicao de Pagamento'], [146, 720, 'BOL 28 DIAS'],
    [20, 700, 'Referencia'], [169, 700, 'Descricao'], [336, 700, 'Qtde'], [364, 700, 'Vl.Unitario Vl.Desconto'], [475, 700, 'Impostos'], [524, 700, 'Valor Total'],
    [20, 688, '74641R61BR'], [169, 688, 'AMBRA UNITEK PLUS 10W40 (1X20L)'], [341, 688, '1,00'], [378, 688, '1.221,92'], [438, 688, '195,51'], [500, 688, '0,00'], [540, 688, '1.026,41'],
    [151, 676, 'VALOR TOTAL DOS PRODUTOS'], [339, 676, '1,00'], [374, 676, '1.221,92'], [435, 676, '195,51'], [498, 676, '0,00'], [536, 676, '1.026,41'],
    [17, 640, 'Total do Orcamento:'], [141, 640, '1.026,41'],
  ]));
  assert.deepEqual(pme.itens.map((i) => [i.codigo, i.quantidade, i.preco_unitario, i.desconto]), [['74641R61BR', 1, 1221.92, 195.51]]);
  assert.deepEqual([pme.condicoes.valor_desconto, pme.condicoes.condicao_pagamento, pme.total_geral], [195.51, 'BOL 28 DIAS', 1026.41]);
  // Preço Cad. | Preço Bruto | Preço Final | Desc. | Preço Total → o preço final (não o de tabela nem o desconto)
  const gr = await lerCotacaoPdf(pdfDeTexto([
    [20, 700, 'Codigo'], [70, 700, 'Descricao'], [190, 700, 'Qtde'], [230, 700, 'Preco Cad.'], [290, 700, 'Preco Bruto'], [350, 700, 'Preco Final'], [410, 700, 'Desc. T'], [460, 700, 'Preco Total'],
    [20, 688, '010108'], [70, 688, 'FONTE CHAVEADA'], [200, 688, '5'], [235, 688, '1.097,60'], [295, 688, '5.488,00'], [352, 688, '980,0000'], [412, 688, '588,00'], [465, 688, '4.900,00'],
  ]));
  assert.deepEqual(gr.itens.map((i) => [i.codigo, i.descricao, i.quantidade, i.preco_unitario, i.total]), [['010108', 'FONTE CHAVEADA', 5, 980, 4900]]);
  // desconto no fim que não está nos itens: vira o desconto da proposta (soma dos itens − total geral)
  const ds = await lerCotacaoPdf(pdfDeTexto([
    [40, 700, 'Codigo'], [100, 700, 'Descricao'], [300, 700, 'Qtd'], [360, 700, 'Vl. Unitario'], [460, 700, 'Vl. Total'],
    [40, 688, 'X1'], [100, 688, 'PARAFUSO'], [305, 688, '10'], [370, 688, '10,00'], [470, 688, '100,00'],
    [300, 650, 'Desconto:'], [470, 650, '15,00'], [300, 638, 'Valor Total:'], [470, 638, '85,00'],
  ]));
  assert.equal(ds.condicoes.valor_desconto, 15);
  assert.equal(ds.itens[0].preco_unitario, 10);
});

test('mapa: preço cheio e desconto do item aparecem; a comparação é pelo líquido', () => {
  const itens = [{ ordem: 1, descricao: 'OLEO 10W40', quantidade: 100, unidade: 'l' }];
  const fs = [{ id: 'a', nome: 'A', moeda: 'R$', respondeu: 1 }, { id: 'b', nome: 'B', moeda: 'R$', respondeu: 1 }];
  const m = F.montarMapa(itens, fs, [
    { fornecedor_id: 'a', ordem: 1, preco_unitario: 51.3205, preco_cheio: 61.096 }, // cheio maior, líquido menor
    { fornecedor_id: 'b', ordem: 1, preco_unitario: 55 },
  ], {});
  const oa = m.linhas[0].ofertas.find((o) => o.fornecedor_id === 'a');
  assert.deepEqual([oa.preco, oa.preco_cheio, oa.desconto_pct, oa.desconto_brl, oa.menor], [51.3205, 61.096, 16, 977.55, true]);
  assert.equal(m.fornecedores.find((f) => f.id === 'a').desconto_itens, 977.55);
  assert.equal(m.fornecedores.find((f) => f.id === 'a').total_brl, 5132.05); // total pelo líquido
  assert.equal(m.linhas[0].ofertas.find((o) => o.fornecedor_id === 'b').preco_cheio, null);
  const g = F.agruparEscolhas(itens, [{ fornecedor_id: 'a', ordem: 1, preco_unitario: 51.3205, preco_cheio: 61.096, escolhido: 1 }]);
  assert.equal(g.get('a')[0].preco_cheio, 61.096); // segue para o pedido
});

test('embalagem: pedimos em litro/kg, o fornecedor cota o balde → preço por unidade nossa', () => {
  assert.deepEqual(F.conteudoEmbalagem('AMBRA UNITEK PLUS 10W40 (1X20L)'), { qtd: 20, base: 'L', txt: '1X20L' });
  assert.deepEqual(F.conteudoEmbalagem('GRAXA 4 X 5KG'), { qtd: 20, base: 'KG', txt: '4X5KG' });
  assert.equal(F.conteudoEmbalagem('ADITIVO 500ML').qtd, 0.5);
  assert.equal(F.conteudoEmbalagem('OLEO 10W40'), null); // 10W40 não é medida
  assert.equal(F.conteudoEmbalagem('ROLAMENTO 6205 2Z'), null);
  const oleo = { ordem: 1, codigo: '74641R61BR', descricao: 'OLEO 10W40', unidade: 'l', quantidade: 100 };
  const balde = { codigo: '74641R61BR', descricao: 'AMBRA UNITEK PLUS 10W40 (1X20L)', quantidade: 1, unidade: null };
  assert.equal(F.fatorEmbalagem(oleo, balde), 20);
  assert.equal(F.fatorEmbalagem(oleo, { ...balde, unidade: 'LT' }), 1); // já cotou por litro
  assert.equal(F.fatorEmbalagem(oleo, { ...balde, quantidade: 100 }), 1); // cotou os 100: preço por litro
  assert.equal(F.fatorEmbalagem({ ...oleo, unidade: 'UN' }, balde), 1); // pedimos o balde (UN): sem conversão
  assert.deepEqual(F.fatoresEmbalagem([oleo], [balde]), { 1: { 0: { fator: 20, txt: '1X20L' } } });
  assert.match(F.vincularItens([oleo], [balde], [])[1].nota, /embalagem 1X20L: preço dividido por 20 \(por l\); 5 embalagem/);
});

test('senha: scrypt confere e recusa', () => {
  const h = hashSenha('segredo1');
  assert.ok(confereSenha('segredo1', h));
  assert.ok(!confereSenha('outra', h));
  assert.ok(!confereSenha('segredo1', 'lixo'));
});

test('xlsx: gera e lê de volta', () => {
  const buf = gerarXlsx([['a', 1.5, { v: 'x', s: 2 }], [null, { f: 'B1*2', s: 3 }, 'ção']]);
  const g = lerXlsx(buf);
  assert.equal(g[0][0], 'a');
  assert.equal(g[0][1], 1.5);
  assert.equal(g[1][2], 'ção');
});

test('alçada: limite por valor, vazio = sem limite', () => {
  assert.ok(F.podeAprovarPedido({ papeis: 'aprovador_pedido', alcada: '50000' }, 49999));
  assert.ok(!F.podeAprovarPedido({ papeis: 'aprovador_pedido', alcada: 50000 }, 50001));
  assert.ok(F.podeAprovarPedido({ papeis: 'aprovador_pedido', alcada: null }, 1e9));
  assert.ok(!F.podeAprovarPedido({ papeis: 'comprador', alcada: null }, 10));
});

test('Outlook: token da Microsoft conferido (assinatura, emissor, endereço, validade)', async () => {
  const { criarValidadorOutlook, cartaoAprovacao, scriptDoCartao } = require('../server/outlook');
  const crypto = require('node:crypto');
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const outra = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const assinar = (corpo, chave = privateKey) => {
    const dados = `${b64({ alg: 'RS256', kid: 'k1' })}.${b64(corpo)}`;
    return `Bearer ${dados}.${crypto.sign('RSA-SHA256', Buffer.from(dados), chave).toString('base64url')}`;
  };
  const validar = criarValidadorOutlook({ buscarChaves: async () => [jwk] });
  const ok = { iss: 'https://substrate.office.com/sts/', aud: 'https://portal.exemplo', sub: 'Apr@X.com', exp: Math.floor(Date.now() / 1000) + 600 };
  assert.deepEqual(await validar(assinar(ok), 'https://portal.exemplo/'), { email: 'apr@x.com' });
  await assert.rejects(validar(assinar(ok, outra), 'https://portal.exemplo'), /assinatura/);
  await assert.rejects(validar(assinar(ok), 'https://outro.exemplo'), /outro endereço/);
  await assert.rejects(validar(assinar({ ...ok, iss: 'https://falso/' }), 'https://portal.exemplo'), /emissor/);
  await assert.rejects(validar(assinar({ ...ok, exp: 1 }), 'https://portal.exemplo'), /vencido/);
  await assert.rejects(validar('', 'https://portal.exemplo'), /sem token/);
  // modelo atual: token do Microsoft Entra para o nosso aplicativo (AAD-OBO)
  const T = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
  const vE = criarValidadorOutlook({ buscarChaves: async () => [], buscarChavesEntra: async () => [jwk], entra: () => ({ tenant: T, publicos: ['app-id-1', 'api://auth-am-x/app-id-1'] }) });
  const okE = { iss: `https://login.microsoftonline.com/${T}/v2.0`, tid: T, aud: 'app-id-1', azp: '48af08dc-f6d2-435f-b2a7-069abd99c086', preferred_username: 'Apr@X.com', exp: Math.floor(Date.now() / 1000) + 600 };
  assert.deepEqual(await vE(assinar(okE), 'https://portal.exemplo'), { email: 'apr@x.com' });
  assert.deepEqual(await vE(assinar({ ...okE, iss: `https://sts.windows.net/${T}/`, aud: 'api://auth-am-x/app-id-1', azp: undefined, appid: '48af08dc-f6d2-435f-b2a7-069abd99c086', preferred_username: undefined, upn: 'apr@x.com' })), { email: 'apr@x.com' });
  await assert.rejects(vE(assinar({ ...okE, aud: 'outro-app' })), /outro aplicativo \(iss=/);
  await assert.rejects(vE(assinar({ ...okE, tid: 'cccccccc-1111-2222-3333-dddddddddddd', iss: 'https://login.microsoftonline.com/cccccccc-1111-2222-3333-dddddddddddd/v2.0' })), /outra organização/);
  await assert.rejects(vE(assinar({ ...okE, azp: 'app-qualquer' })), /pedido por outro aplicativo/);
  await assert.rejects(vE(assinar(okE, outra)), /assinatura/);
  await assert.rejects(criarValidadorOutlook({ buscarChavesEntra: async () => [jwk], entra: () => ({ tenant: '', publicos: [] }) })(assinar(okE)), /não configurado/);
  // cartão: ações com o token do link; JSON não fecha o <script> do e-mail
  const r = { titulo: 'Aprovação </script>', secao: 'S', sub: '1 item', dados: [{ rotulo: 'Tipo', valor: 'Estoque' }], linhas: [[1, { codigo: '9', texto: 'Óleo' }, '2 L']] };
  const c = cartaoAprovacao(r, { originator: 'orig', acaoUrl: 'https://p/x', token: 'tok' });
  assert.equal(c.actions[0].type, 'Action.Http');
  assert.equal(c.actions[0].style, 'positive');
  // Reprovar envia direto o motivo, que fica à vista no cartão (sem painel escondido)
  assert.equal(c.actions[1].type, 'Action.Http');
  assert.deepEqual(JSON.parse(c.actions[1].body), { token: 'tok', acao: 'reprovar', comentario: '{{motivo.value}}', obs: '{{obs.value}}' });
  const campos = c.body.at(-1).items;
  assert.equal(campos[1].type, 'Input.ChoiceSet');
  assert.equal(campos[2].id, 'obs');
  assert.ok(!JSON.stringify(c).includes('ShowCard'));
  assert.ok(!scriptDoCartao(c).slice(0, -9).includes('</script>'));
});

test('cartão do Outlook: recusar itens da solicitação (marcar e aprovar o restante)', () => {
  const { cartaoAprovacao } = require('../server/outlook');
  const r = { tipo: 'solicitacao', codigo: 'SC-1', titulo: 'x', secao: 's', sub: '', dados: [], linhas: [[1, { texto: 'A' }, '1'], [2, { texto: 'B' }, '2']] };
  const c = cartaoAprovacao(r, { originator: 'o', acaoUrl: 'https://p/x', token: 't' });
  const toggles = JSON.stringify(c.body).match(/"Input.Toggle"/g) || [];
  assert.equal(toggles.length, 2);
  const aprovar = JSON.parse(c.actions.find((a) => a.title === 'Aprovar').body);
  assert.equal(aprovar.recusar, '{{rec_1.value}},{{rec_2.value}}');
  // um item só (ou pedido): sem marcar itens
  assert.equal(JSON.stringify(cartaoAprovacao({ ...r, linhas: [r.linhas[0]] }, { originator: 'o', acaoUrl: 'u', token: 't' })).includes('Input.Toggle'), false);
  const F = require('../server/suprimentos/fluxo');
  assert.deepEqual(F.ordensRecusadas('1,,3,'), [1, 3]);
  assert.deepEqual(F.ordensRecusadas([2, '2', 'x']), [2]);
});

test('dispositivo da decisão e acesso automático', () => {
  assert.equal(F.descreverDispositivo('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), 'no celular (iPhone · Safari)');
  assert.equal(F.descreverDispositivo('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'no computador (Windows · Edge)');
  assert.equal(F.descreverDispositivo('Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'), 'no celular (Android · Chrome)');
  assert.equal(F.descreverDispositivo('node'), '');
  assert.equal(F.descreverDispositivo(''), '');
  assert.ok(F.pareceAutomatico('Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0 Safari/537.36'));
  assert.ok(F.pareceAutomatico('Microsoft Office Existence Discovery'));
  assert.ok(F.pareceAutomatico(''));
  assert.ok(!F.pareceAutomatico('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1'));
});

test('cadeia de aprovação: acima da alçada segue ao superior; o topo aprova qualquer valor', () => {
  const us = [{ id: 'h', alcada: 1000, superior_id: 'm', ativo: 1 }, { id: 'm', alcada: 5000, superior_id: 'x', ativo: 1 },
    { id: 'x', alcada: 9000, superior_id: 'd', ativo: 0 }, { id: 'd', alcada: 10, superior_id: null, ativo: 1 }];
  const porId = new Map(us.map((u) => [u.id, u]));
  assert.equal(F.proximoAprovador(porId.get('h'), 800, porId), null); // dentro da alçada
  assert.equal(F.proximoAprovador(porId.get('h'), 1500, porId), 'm');
  assert.equal(F.proximoAprovador(porId.get('m'), 7000, porId), 'd'); // pula o inativo
  assert.equal(F.proximoAprovador(porId.get('d'), 1e9, porId), null); // topo
  assert.deepEqual(F.cadeiaAprovacao('h', 7000, porId), ['h', 'm', 'd']);
  assert.deepEqual(F.cadeiaAprovacao('h', 3000, porId), ['h', 'm']);
  assert.ok(F.cicloSuperior('d', 'h', porId)); // h → m → x → d: d superior de h fecharia o ciclo
  assert.ok(!F.cicloSuperior('h', 'd', porId));
  assert.ok(F.podeAprovarSolicitacao({ id: 'h', papeis: '' }, 's', 'h'));
  assert.ok(!F.podeAprovarSolicitacao({ id: 'm', papeis: 'aprovador' }, 's', 'h')); // não é o vinculado
  assert.ok(F.podeAprovarSolicitacao({ id: 'a', papeis: 'admin' }, 's', 'h')); // administrador, no lugar
  assert.ok(F.podeAprovarPedidoAgora({ id: 'm', papeis: '' }, { aprovador_atual_id: 'm', valor_brl: 1e6 }));
  assert.equal(F.acaoPara({ id: 'a', papeis: 'admin' }, { etapa: 'aprovacao', status: 'em_aprovacao', solicitante_id: 's', aprovador_sol_id: 'h', pedidos: [] }), null); // não notifica o admin
});

test('saldos: recebido direto na fazenda já conta como entregue, sem passar pelo CD', () => {
  const [x] = F.saldosPedido([{ ordem: 1, quantidade: 100 }], [{ ordem: 1, quantidade: 30 }, { ordem: 1, quantidade: 50, no_destino: 1 }],
    [{ ordem: 1, quantidade: 20, entregue: 1 }, { ordem: 1, quantidade: 10, entregue: 0 }]);
  assert.deepEqual([x.recebida, x.recebida_fazenda, x.a_receber, x.no_almox, x.em_transito, x.entregue], [80, 50, 20, 0, 10, 70]);
  assert.equal(F.situacaoLogistica([x]), 'em_transito');
});

test('notificação: a etapa chega para quem age nela', () => {
  const solic = { id: 'u1', papeis: 'solicitante' };
  const aprov = { id: 'u2', papeis: 'aprovador' };
  const comp = { id: 'u3', papeis: 'comprador' };
  const alc = { id: 'u4', papeis: 'aprovador_pedido', alcada: 1000 };
  const card = (etapa, extra = {}) => ({ etapa, status: 'x', solicitante_id: 'u1', pedidos: [], ...extra });
  assert.equal(F.acaoPara(solic, card('rascunho')), null);
  assert.equal(F.acaoPara(solic, card(null, { status: 'reprovada' })), 'Corrigir e reenviar');
  assert.equal(F.acaoPara(aprov, card(null, { status: 'reprovada' })), null);
  assert.equal(F.acaoPara(aprov, card('aprovacao')), 'Aprovar a solicitação');
  assert.equal(F.acaoPara(aprov, card('aprovacao', { solicitante_id: 'u2' })), null); // não aprova a própria
  assert.equal(F.acaoPara(solic, card('aprovacao')), null);
  assert.equal(F.acaoPara(comp, card('cotar')), 'Abrir a cotação');
  assert.equal(F.acaoPara(comp, card('mapa')), 'Escolher e gerar os pedidos');
  assert.equal(F.acaoPara(alc, card('aprovacao_pedido', { pedidos: [{ status: 'em_aprovacao', valor_brl: 900 }] })), 'Aprovar o pedido');
  assert.equal(F.acaoPara(alc, card('aprovacao_pedido', { pedidos: [{ status: 'em_aprovacao', valor_brl: 5000 }] })), null); // acima da alçada
  assert.equal(F.acaoPara({ id: 'a', papeis: 'admin' }, card('cotacao')), 'Lançar as propostas');
});

test('mapa: menor preço por item e sugestão (US$ convertido pelo dólar)', () => {
  const itens = [{ ordem: 1, descricao: 'A', quantidade: 10 }, { ordem: 2, descricao: 'B', quantidade: 2 }];
  const fs2 = [{ id: 'f1', nome: 'Um', moeda: 'R$', respondeu: 1 }, { id: 'f2', nome: 'Dois', moeda: 'US$', respondeu: 1 }];
  const precos = [{ fornecedor_id: 'f1', ordem: 1, preco_unitario: 10 }, { fornecedor_id: 'f1', ordem: 2, preco_unitario: 100 },
    { fornecedor_id: 'f2', ordem: 1, preco_unitario: 1.8 }, { fornecedor_id: 'f2', ordem: 2, preco_unitario: 30 }];
  const m = F.montarMapa(itens, fs2, precos, { dolar: 5 });
  assert.equal(m.sugestao.por_item.get(1), 'f2'); // 1,80 × 5 = R$ 9 < R$ 10
  assert.equal(m.sugestao.por_item.get(2), 'f1'); // 100 < 30 × 5 = 150
});

test('mapa: "não tem", similar e total equalizado', () => {
  const itens = [{ ordem: 1, descricao: 'A', quantidade: 1 }, { ordem: 2, descricao: 'B', quantidade: 2 }, { ordem: 3, descricao: 'C', quantidade: 1 }];
  const fs2 = [{ id: 'f1', nome: 'Um', moeda: 'R$', respondeu: 1 }, { id: 'f2', nome: 'Dois', moeda: 'R$', respondeu: 1 }];
  const precos = [{ fornecedor_id: 'f1', ordem: 1, preco_unitario: 10 }, { fornecedor_id: 'f1', ordem: 2, preco_unitario: null, situacao: 'nao_tem' },
    { fornecedor_id: 'f2', ordem: 1, preco_unitario: 12, situacao: 'similar' }, { fornecedor_id: 'f2', ordem: 2, preco_unitario: 50 }];
  const m = F.montarMapa(itens, fs2, precos, {});
  const l2 = m.linhas.find((l) => l.item.ordem === 2);
  assert.deepEqual(l2.nao_tem, ['f1']);
  assert.equal(l2.ofertas.length, 1); // "não tem" não vira oferta
  assert.equal(m.linhas[0].ofertas.find((o) => o.fornecedor_id === 'f2').similar, true);
  const f1 = m.fornecedores.find((f) => f.id === 'f1');
  const f2 = m.fornecedores.find((f) => f.id === 'f2');
  assert.equal(f1.total_brl, 10);
  // desconto da proposta: sai do total (frete − desconto)
  assert.equal(F.montarMapa(itens, fs2.map((f) => (f.id === 'f1' ? { ...f, valor_frete: 3, valor_desconto: 5 } : f)), precos, {}).fornecedores.find((f) => f.id === 'f1').total_brl, 8);
  assert.equal(f1.total_equalizado_brl, 110); // 10 + item 2 pelo menor dos outros (2 × 50)
  assert.equal(f1.equalizado_incompleto, 1); // item 3: ninguém cotou
  assert.equal(f2.total_equalizado_brl, 112); // faltou só o item 3, sem preço de ninguém
  // item não autorizado pela direção: sai das linhas, dos totais e da sugestão
  const sem2 = F.montarMapa(itens.map((i) => (i.ordem === 2 ? { ...i, situacao: 'nao_autorizado', situacao_motivo: 'caro' } : i)), fs2, precos, {});
  assert.deepEqual(sem2.linhas.map((l) => l.item.ordem), [1, 3]);
  assert.deepEqual(sem2.fora, [{ ordem: 2, descricao: 'B', quantidade: 2, unidade: undefined, situacao: 'nao_autorizado', motivo: 'caro' }]);
  assert.equal(sem2.fornecedores.find((f) => f.id === 'f2').total_brl, 12);
  assert.equal(sem2.sugestao.por_item.has(2), false);
});

test('compradores: quem mexe na compra e para quem vai a etapa', () => {
  const c1 = { id: 'c1', papeis: 'comprador' }; const c2 = { id: 'c2', papeis: 'comprador' };
  const gst = { id: 'g', papeis: 'comprador,gestor_compras' }; const so = { id: 's', papeis: 'gestor_compras' };
  assert.equal(F.compradorPode(c1, null), true); // fila livre
  assert.equal(F.compradorPode(c1, 'c1'), true);
  assert.equal(F.compradorPode(c2, 'c1'), false);
  assert.equal(F.compradorPode(gst, 'c1'), true);
  assert.equal(F.compradorPode(so, null), false); // gestor sem papel de comprador só troca, não cota
  const card = (etapa, comprador_id) => ({ etapa, status: 'aprovada', solicitante_id: 'x', comprador_id });
  assert.equal(F.acaoPara(c1, card('cotar', 'c1')), 'Abrir a cotação');
  assert.equal(F.acaoPara(c2, card('cotar', 'c1')), null);
  assert.equal(F.acaoPara(c2, card('cotar', null)), 'Abrir a cotação');
  assert.equal(F.acaoPara(gst, card('mapa', 'c1')), null); // o gestor não recebe a etapa dos outros
  // categoria com mais itens (empate: a do primeiro item); comprador inativo é ignorado
  const cat = new Map([[1, 10], [2, 20], [3, 20]]);
  const itens = [{ ordem: 1, item_id: 1 }, { ordem: 2, item_id: 2 }, { ordem: 3, item_id: 3 }, { ordem: 4, item_id: null }];
  assert.equal(F.compradorPorCategoria(itens, cat, [{ categoria_id: 10, usuario_id: 'c1' }, { categoria_id: 20, usuario_id: 'c2' }], ['c1', 'c2']), 'c2');
  assert.equal(F.compradorPorCategoria(itens, cat, [{ categoria_id: 10, usuario_id: 'c1' }, { categoria_id: 20, usuario_id: 'c2' }], ['c1']), 'c1');
  assert.equal(F.compradorPorCategoria(itens.slice(1, 2).concat([{ ordem: 1, item_id: 1 }]), cat, [{ categoria_id: 10, usuario_id: 'c1' }, { categoria_id: 20, usuario_id: 'c2' }], ['c1', 'c2']), 'c1'); // empate: o primeiro item
  assert.equal(F.compradorPorCategoria([{ ordem: 1, item_id: null }], cat, [], ['c1']), null);
});

test('cotação em PDF do fornecedor: linhas com preço, condições e vínculo com os nossos itens', async () => {
  const r = await lerCotacaoPdf(pdfDeTexto(COTACAO_PDF));
  assert.deepEqual(r.itens.map((i) => [i.codigo, i.descricao, i.quantidade, i.unidade, i.preco_unitario, i.total]), [
    ['84465874', 'SUPORTE DE ACO DO RESFRIAME', 1, 'UN', 171.67, 171.67], // "IMEDIATO" (coluna de remessa) não entra na descrição
    ['84037971', 'PARAFUSO', 2, 'UN', 18.44, 36.87],
    ['86980549', 'MOLA HELICOIDAL CILINDRICA', 3, 'PC', 677.39, 2032.16], // descrição continua na linha de baixo
    ['279492A1', 'INDICADOR DE RESTRICAO', 1, 'PEC', 6800, 6800], // código com letra
  ]);
  assert.deepEqual(r.condicoes, { condicao_pagamento: '28 dias apos a emissao da Nota', validade: '2026-12-25', frete: 'CIF', prazo_entrega_dias: null, moeda: 'R$',
    valor_frete: null, valor_desconto: null });
  const nossos = [{ ordem: 1, descricao: 'SUPORTE DE AÇO DO RESFRIAMENTO', quantidade: 1, unidade: 'UN' }, { ordem: 2, descricao: 'PARAFUSO CASE', quantidade: 2, unidade: 'UN' },
    { ordem: 3, descricao: 'Mola', quantidade: 1, unidade: 'PC', observacao: 'ref. 86980549' }, { ordem: 4, descricao: 'SENSOR', quantidade: 1 }, { ordem: 5, item_id: 77, descricao: 'INDICADOR FILTRO AR', quantidade: 1 }];
  let v = F.vincularItens(nossos, r.itens);
  assert.deepEqual(v[1], { linha: 0, como: 'automatico', nota: null }); // descrição cortada (RESFRIAME) e acento
  assert.equal(v[2].como, 'sugestao'); // só "PARAFUSO": para conferir
  assert.deepEqual(v[3], { linha: 2, como: 'codigo', nota: 'o fornecedor cotou 3 PC' }); // número de peça na observação; quantidade diferente
  assert.equal(v[4], undefined);
  // de-para salvo deste fornecedor: o nosso item 77 é o 279492A1 dele
  v = F.vincularItens(nossos, r.itens, [{ codigo_fornecedor: '279492-A1', item_id: 77 }]);
  assert.equal(v[5].como, 'depara');
  assert.equal(v[5].linha, 3);
  assert.equal(F.chaveFornecedor({ documento: '02.227.267/0001-41' }), 'cnpj:02227267');
  assert.equal(F.chaveFornecedor({ nome: 'Peças Já' }), 'nome:PECAS JA');
});

test('tela Suprimentos: pelo papel da tela ou por qualquer papel do fluxo', () => {
  assert.equal(F.veSuprimentos({ papeis: 'suprimentos' }), true); // só consulta
  assert.equal(F.veSuprimentos({ papeis: 'lavouras,comprador' }), true);
  assert.equal(F.veSuprimentos({ papeis: 'admin' }), true);
  assert.equal(F.veSuprimentos({ papeis: 'lavouras,financeiro' }), false);
  assert.ok(F.PAPEIS.suprimentos && !F.PAPEIS_SUPRIMENTOS.includes('suprimentos')); // aparece em "Telas do portal"
});

test('perfis de acesso: permissões, papéis que vêm delas e cadastro antigo', () => {
  const almox = { papeis: '', perfis: 'p1', permissoes: 'recebimento.ver,recebimento.incluir,recebimento.editar' };
  assert.equal(F.pode(almox, 'recebimento', 'incluir'), true);
  // receber no CD (Incluir) não faz almoxarife: o almoxarife é quem confirma no destino (Editar)
  assert.equal(F.papeisDe({ papeis: '', perfis: 'p3', permissoes: 'recebimento.ver,recebimento.incluir' }).has('almoxarife'), false);
  assert.equal(F.pode({ papeis: 'comprador' }, 'recebimento', 'incluir'), true); // comprador recebe no CD
  assert.equal(F.pode({ papeis: 'comprador' }, 'recebimento', 'editar'), false); // e não confirma na fazenda
  assert.equal(F.pode(almox, 'pedidos_aprovados', 'ver'), false);
  assert.ok(F.papeisDe(almox).has('almoxarife')); // as regras do fluxo continuam perguntando pelo papel
  assert.equal(F.veSuprimentos(almox), true);
  assert.equal(F.veSuprimentos({ papeis: '', perfis: 'p2', permissoes: 'lavouras.ver' }), false);
  // com perfil, os papéis antigos do cadastro não valem (só o administrador)
  const migrado = { papeis: 'comprador', perfis: '', permissoes: '' };
  assert.equal(F.tem(migrado, 'comprador'), false);
  assert.equal(F.pode({ papeis: 'admin', perfis: '' }, 'financeiro', 'editar'), true);
  // botão Sincronizar: pela permissão do perfil (o administrador sempre)
  assert.ok(F.TODAS_PERMISSOES.includes('sincronizacao.editar'));
  assert.equal(F.pode({ papeis: '', perfis: 'p3', permissoes: 'sincronizacao.editar' }, 'sincronizacao', 'editar'), true);
  assert.equal(F.pode(almox, 'sincronizacao', 'editar'), false);
  assert.equal(F.pode({ papeis: 'admin', perfis: '' }, 'sincronizacao', 'editar'), true);
  // sem perfil (cadastro antigo): o que o papel fazia
  assert.equal(F.pode({ papeis: 'comprador' }, 'pedido_direto', 'incluir'), true);
  assert.equal(F.pode({ papeis: 'solicitante' }, 'pedido_direto', 'incluir'), false);
  assert.equal(F.permissoesValidas(['lavouras.ver', 'x.y', 'lavouras.ver', 'contratos.excluir']), 'lavouras.ver');
});

test('etapas do painel', () => {
  assert.equal(F.etapaDe({ status: 'rascunho' }), 'rascunho');
  assert.equal(F.etapaDe({ status: 'em_aprovacao' }), 'aprovacao');
  assert.equal(F.etapaDe({ status: 'aprovada' }, null), 'cotar');
  assert.equal(F.etapaDe({ status: 'em_cotacao' }, { status: 'aberta' }, []), 'cotacao');
  assert.equal(F.etapaDe({ status: 'em_cotacao' }, { status: 'mapa' }, [{ status: 'reprovado' }]), 'mapa');
  assert.equal(F.etapaDe({ status: 'em_pedido' }, { status: 'fechada' }, [{ status: 'em_aprovacao' }, { status: 'aprovado' }]), 'aprovacao_pedido');
  assert.equal(F.etapaDe({ status: 'em_pedido' }, { status: 'fechada' }, [{ status: 'aprovado' }, { status: 'cancelado' }]), 'concluida'); // aprovado = fim do fluxo
  assert.equal(F.etapaDe({ status: 'concluida' }, { status: 'fechada' }, [{ status: 'faturado' }]), 'concluida');
});

test('fluxo completo pelas rotas: solicitação → aprovação → cotação (planilha) → mapa → pedido → alçada → NF', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  await query("INSERT INTO sscrop_dolar (codigo, tipo, valor) VALUES ('PTAX', 'ptax', 5)");
  await query(`INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, valor_total)
    VALUES ('NF1', 'nfe', '123', '2099-01-01', 'AGRO UM LTDA', '11.222.333/0001-44', 1000)`).catch((e) => { throw e; });

  const app = express();
  const router = express.Router();
  router.use('/sup', express.json({ limit: '15mb' }));
  const rota = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(500).json({ error: e.message }); } };
  const emails = []; // aprovação por e-mail: captura em vez de enviar
  let falharEmail = false;
  let atualizacoesNotas = 0; // nota que chega no receptor depois da sincronização do dia
  const atualizarNotas = async () => { atualizacoesNotas += 1; await query(`INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, valor_total)
    VALUES ('NF-NOVA', 'nfe', '665906', '2026-12-16', 'Agrosul Maquinas', '11.222.333/0001-44', 99) ON CONFLICT (chave) DO NOTHING`); };
  let produtosAtualizados = 0;
  const atualizarProdutos = async () => { produtosAtualizados += 1; return { status: 'ok', registros: 1388 }; };
  rotasSuprimentos(router, { query, atualizarNotas, atualizarProdutos, dialeto: 'postgres', rota, logger: {}, enviarEmail: async (m) => { if (falharEmail) return { ok: false, erro: 'SMTP fora.' }; emails.push(m); return { ok: true }; }, intervaloReenvioMs: 300,
    validarOutlook: async (auth) => { const m = /^Bearer (\S+@\S+)$/.exec(auth || ''); if (!m) throw new Error('sem token'); return { email: m[1] }; } });
  process.env.OUTLOOK_ORIGINATOR = 'teste-originator';
  process.env.OUTLOOK_CARTAO = 'sim';
  const linkDe = (para, texto) => { const m = emails.filter((e) => e.para === para && e.assunto.includes(texto)).pop(); return m && new URL(m.html.match(/href="([^"?]+)\?acao=aprovar"/)[1]).pathname.replace('/api/sup', ''); };
  app.use('/api', router);
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/api/sup`;
  const cookies = {};
  const chamar = async (quem, metodo, url, corpo) => {
    const r = await fetch(base + url, { method: metodo, headers: { 'content-type': 'application/json', cookie: cookies[quem] || '' },
      body: corpo ? JSON.stringify(corpo) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookies[quem] = sc.split(';')[0];
    const tipo = r.headers.get('content-type') || '';
    return { status: r.status, corpo: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  try {
    assert.equal((await chamar('adm', 'GET', '/sessao')).corpo.configurar, true);
    assert.equal((await chamar('adm', 'POST', '/configurar', { nome: 'Adm', email: 'adm@x.com', senha: '123456' })).status, 200);
    assert.equal((await chamar('adm', 'POST', '/configurar', { nome: 'B', email: 'b@x.com', senha: '123456' })).status, 409);
    // usuários: solicitante, aprovador e aprovador de pedido com alçada de R$ 1.000
    for (const [email, papeis, alcada] of [['sol@x.com', ['solicitante'], null], ['apr@x.com', ['aprovador', 'aprovador_pedido'], 1000]]) {
      assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: email, email, senha: '123456', papeis, alcada })).status, 200);
    }
    // vínculos: sem aprovador vinculado, o solicitante não envia
    const usr = async () => (await chamar('adm', 'GET', '/usuarios')).corpo.usuarios;
    const idDe = async (email) => (await usr()).find((x) => x.email === email).id;
    const salvarUsuario = async (email, mudar) => { const x = (await usr()).find((y) => y.email === email);
      return chamar('adm', 'POST', '/usuarios', { ...x, papeis: x.papeis.split(','), alcada: x.alcada == null ? '' : String(x.alcada), ativo: Boolean(Number(x.ativo)), ...mudar }); };
    assert.equal((await chamar('sol', 'POST', '/entrar', { email: 'sol@x.com', senha: 'errada' })).status, 401);
    assert.equal((await chamar('sol', 'POST', '/entrar', { email: 'sol@x.com', senha: '123456' })).status, 200);
    assert.equal((await chamar('apr', 'POST', '/entrar', { email: 'apr@x.com', senha: '123456' })).status, 200);
    assert.equal((await chamar('sol', 'GET', '/usuarios')).status, 403);

    // perfis de acesso: a primeira leitura cria um perfil por papel antigo e marca nos usuários (mesmo acesso de antes)
    const dadosUsr = (await chamar('adm', 'GET', '/usuarios')).corpo;
    assert.ok(dadosUsr.perfis.some((x) => x.id === 'padrao-comprador'));
    assert.equal(dadosUsr.usuarios.find((x) => x.email === 'sol@x.com').perfis, 'padrao-solicitante');
    assert.ok((await chamar('sol', 'GET', '/sessao')).corpo.usuario.permissoes.includes('solicitacoes.incluir'));
    // perfil só de consulta do recebimento: vê Recebimento e envio, não vê Pedidos aprovados nem abre solicitação
    const perf = await chamar('adm', 'POST', '/perfis', { nome: 'Consulta recebimento', permissoes: ['recebimento.ver', 'nao.existe'] });
    assert.equal(perf.status, 200);
    assert.equal((await chamar('adm', 'POST', '/perfis', { nome: 'consulta RECEBIMENTO' })).status, 409); // nome repetido
    assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: 'Rec', email: 'rec@x.com', senha: '123456', perfis: [perf.corpo.id] })).status, 200);
    assert.equal((await chamar('rec', 'POST', '/entrar', { email: 'rec@x.com', senha: '123456' })).status, 200);
    // a marca antiga (recebimento.ver) foi gravada como a nova (Recebimento no CD e envio · Ver); a chave interna vem junto
    assert.deepEqual((await chamar('rec', 'GET', '/sessao')).corpo.usuario.permissoes.sort(), ['recebimento.ver', 'recebimento_cd.ver']);
    assert.equal((await chamar('rec', 'GET', '/logistica')).status, 200);
    assert.equal((await chamar('rec', 'GET', '/pedidos-aprovados')).status, 403);
    assert.equal((await chamar('rec', 'POST', '/envios', {})).status, 403);
    assert.equal((await chamar('rec', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', itens: [{ descricao: 'X', quantidade: 1 }] })).status, 403);
    assert.equal((await chamar('rec', 'GET', '/usuarios')).status, 403);
    assert.equal((await chamar('adm', 'POST', `/perfis/${perf.corpo.id}/excluir`)).status, 409); // em uso
    // o perfil muda e vale no próximo clique (o cache é limpo ao salvar)
    assert.equal((await chamar('adm', 'POST', '/perfis', { id: perf.corpo.id, nome: 'Consulta recebimento', permissoes: ['recebimento.ver', 'pedidos_aprovados.ver'] })).status, 200);
    assert.equal((await chamar('rec', 'GET', '/pedidos-aprovados')).status, 200);
    // Painel de compras: permissão própria; ver pedidos ou ser comprador não basta; o administrador sempre vê
    assert.equal((await chamar('rec', 'GET', '/indicadores')).status, 403);
    assert.equal((await chamar('rec', 'GET', '/sessao')).corpo.usuario.ve_indicadores, false);
    assert.equal((await chamar('sol', 'GET', '/indicadores')).status, 403);
    assert.equal((await chamar('adm', 'GET', '/sessao')).corpo.usuario.ve_indicadores, true);
    assert.equal((await chamar('adm', 'POST', '/perfis', { id: perf.corpo.id, nome: 'Consulta recebimento', permissoes: ['recebimento.ver', 'pedidos_aprovados.ver', 'painel_compras.ver'] })).status, 200);
    assert.equal((await chamar('rec', 'GET', '/sessao')).corpo.usuario.ve_indicadores, true);
    assert.equal((await chamar('rec', 'GET', '/indicadores?atalho=tudo')).status, 200);

    // esqueci minha senha: mesma resposta exista ou não o e-mail; link de uso único que derruba as sessões e já entra
    const nEmails = emails.length;
    assert.equal((await chamar('x', 'POST', '/senha/esqueci', { email: 'ninguem@x.com' })).status, 200);
    assert.equal(emails.length, nEmails);
    const esq = await chamar('x', 'POST', '/senha/esqueci', { email: 'SOL@x.com' });
    assert.equal(esq.status, 200);
    assert.match(esq.corpo.mensagem, /Se o e-mail estiver cadastrado/);
    assert.equal((await chamar('x', 'POST', '/senha/esqueci', { email: 'sol@x.com' })).status, 200); // clique repetido: 1 e-mail só
    const emailSenha = emails.slice(nEmails);
    assert.equal(emailSenha.length, 1);
    assert.equal(emailSenha[0].para, 'sol@x.com');
    const tokSenha = emailSenha[0].html.match(/\?redefinir=([\w-]+)/)[1];
    assert.equal((await chamar('x', 'POST', '/senha/redefinir', { token: 'invalido', nova: 'nova123' })).status, 400);
    assert.equal((await chamar('x', 'POST', '/senha/redefinir', { token: tokSenha, nova: '123' })).status, 400); // curta
    const sessaoVelha = cookies.sol;
    assert.equal((await chamar('sol', 'POST', '/senha/redefinir', { token: tokSenha, nova: 'nova123' })).status, 200);
    assert.equal((await chamar('sol', 'GET', '/sessao')).corpo.usuario.email, 'sol@x.com'); // entrou com a sessão nova
    cookies.velha = sessaoVelha;
    assert.equal((await chamar('velha', 'GET', '/sessao')).corpo.usuario, null); // a sessão antiga caiu
    assert.equal((await chamar('x', 'POST', '/senha/redefinir', { token: tokSenha, nova: 'outra123' })).status, 400); // uso único
    assert.equal((await chamar('x', 'POST', '/entrar', { email: 'sol@x.com', senha: '123456' })).status, 401);
    // trocar senha (logado, com a atual): volta para a de antes
    assert.equal((await chamar('sol', 'POST', '/senha', { atual: 'errada', nova: '123456' })).status, 400);
    assert.equal((await chamar('sol', 'POST', '/senha', { atual: 'nova123', nova: '123456' })).status, 200);

    // aplicação direta com imobilizado (máquina do cadastro da SSCrop): modelo, chassi e ano vêm do cadastro
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema, imobilizado, chassi, ano_fabricacao, marca, tipo_maquina)
      VALUES (197708, 'PLANTADEIRA MOMENTUM 30F', 0, 1, 'M', 'IMOB0036', 'MOM3581900', 2020, 'FENDT', 'I')`);
    assert.equal((await chamar('sol', 'GET', '/maquinas?q=imob0036')).corpo.maquinas[0].chassi, 'MOM3581900');
    const ap = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'aplicacao', prioridade: 'normal', imobilizado_id: 197708, itens: [{ descricao: 'Disco de corte', quantidade: 4 }] });
    const dap = (await chamar('sol', 'GET', `/solicitacoes/${ap.corpo.id}`)).corpo;
    assert.equal(dap.acoes.excluir, true); // rascunho de quem pediu
    assert.equal(dap.imobilizado.codigo, 'IMOB0036');
    assert.equal(dap.imobilizado.ano_fabricacao, 2020);
    assert.equal(dap.solicitacao.imobilizado_descricao, 'PLANTADEIRA MOMENTUM 30F');

    // sem aprovador vinculado não envia; o administrador vincula (solicitação e pedido) no cadastro do solicitante
    const semVinculo = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true, itens: [{ descricao: 'X', quantidade: 1 }] });
    assert.equal(semVinculo.status, 400);
    assert.match(semVinculo.corpo.error, /não tem aprovador da solicitação nem do pedido vinculado/);
    const idApr = await idDe('apr@x.com');
    assert.equal((await salvarUsuario('sol@x.com', { aprovador_sol_id: 'nao-existe' })).status, 400);
    assert.equal((await salvarUsuario('sol@x.com', { aprovador_sol_id: idApr, aprovador_ped_id: idApr })).status, 200);
    assert.equal((await salvarUsuario('apr@x.com', { superior_id: idApr })).status, 400); // superior de si mesmo

    // solicitação (baixa/alta não se escolhem mais: só normal ou urgente)
    assert.equal((await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'alta', itens: [{ descricao: 'X', quantidade: 1 }] })).status, 400);
    const nova = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'urgente', enviar: true,
      itens: [{ descricao: 'Glifosato', unidade: 'L', quantidade: '100', observacao: 'para o pivô 3' }, { descricao: 'Óleo', unidade: 'L', quantidade: 20 }] });
    assert.equal(nova.status, 200);
    const sid = nova.corpo.id;
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${sid}/acao`, { acao: 'aprovar' })).status, 403); // não aprova a própria
    // aprovação por e-mail: só para o aprovador vinculado ao solicitante (o administrador decide pelo portal)
    assert.deepEqual(emails.filter((e) => e.assunto.includes('SC-00002')).map((e) => e.para).sort(), ['apr@x.com']);
    // reenviar: quem pediu (ou o administrador), enquanto em aprovação; link novo para o aprovador
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {})).status, 429); // logo depois do envio
    await new Promise((r) => setTimeout(r, 350));
    const antes = emails.length;
    const re = await chamar('sol', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {});
    assert.equal(re.status, 200);
    assert.deepEqual(re.corpo.enviados.sort(), ['apr@x.com']);
    assert.equal(emails.length, antes + 1);
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {})).status, 429); // clique duplo
    assert.equal(emails.length, antes + 1);
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {})).status, 403);
    // e-mail que não sai: a tela recebe o erro, o histórico não registra e a trava não conta (dá para tentar de novo)
    await new Promise((r) => setTimeout(r, 350));
    falharEmail = true;
    const falha = await chamar('sol', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {});
    assert.equal(falha.status, 409);
    assert.match(falha.corpo.error, /SMTP fora/);
    falharEmail = false;
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${sid}/reenviar-aprovacao`, {})).status, 200);
    await new Promise((r) => setTimeout(r, 350));
    const linkApr = linkDe('apr@x.com', 'SC-00002');
    // Aprovar no e-mail aprova na hora no navegador de verdade; acesso automático (ou ?acao=reprovar) só vê o botão
    const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const html = async (url, ua) => (await fetch(base + url, { headers: ua ? { 'user-agent': ua } : {} })).text();
    assert.match(await html(`${linkApr}?acao=aprovar`, IPHONE), /var AUTO = "aprovar"/);
    assert.match(await html(`${linkApr}?acao=aprovar`, 'Mozilla/5.0 HeadlessChrome/120.0'), /var AUTO = ""/);
    assert.match(await html(`${linkApr}?acao=reprovar`, IPHONE), /var AUTO = ""/);
    // motivo pronto (link do e-mail): reprova na hora com o texto do motivo; motivo desconhecido só abre a página
    assert.match(await html(`${linkApr}?acao=reprovar&motivo=orcamento`, IPHONE), /var AUTO = "reprovar", MOTIVO = "Valor acima do orçamento"/);
    assert.match(await html(`${linkApr}?acao=reprovar&motivo=orcamento`, 'Mozilla/5.0 HeadlessChrome/120.0'), /var AUTO = ""/);
    assert.match(await html(`${linkApr}?acao=reprovar&motivo=<x>`, IPHONE), /var AUTO = "", MOTIVO = ""/);
    const mailApr = emails.filter((e) => e.para === 'apr@x.com' && e.assunto.includes('SC-00002')).pop();
    assert.match(mailApr.html, /Reprovar com o motivo:/);
    assert.match(mailApr.html, /acao=reprovar&motivo=estoque"[^>]*>Já tem no estoque</);
    const pag = await chamar('x', 'GET', linkApr);
    assert.equal(pag.status, 200);
    assert.match(pag.corpo.toString(), /Glifosato/);
    assert.equal((await chamar('apr', 'GET', `/solicitacoes/${sid}`)).corpo.etapa, 'aprovacao'); // abrir o link não decide nada
    assert.equal((await chamar('x', 'POST', linkApr, { acao: 'reprovar' })).status, 400); // reprovar pede motivo
    assert.equal((await chamar('x', 'POST', '/email/naoexiste', { acao: 'aprovar' })).status, 409);
    const ok = await (async () => { const r = await fetch(base + linkApr, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': IPHONE }, body: JSON.stringify({ acao: 'aprovar', comentario: 'ok' }) }); return { status: r.status, corpo: await r.json() }; })();
    assert.equal(ok.status, 200);
    assert.match(ok.corpo.mensagem, /SC-00002 aprovada/);
    assert.equal((await chamar('x', 'POST', linkApr, { acao: 'aprovar' })).status, 409); // uso único
    assert.equal(linkDe('adm@x.com', 'SC-00002'), undefined); // o administrador não recebe (não é o aprovador vinculado)

    // cotação com dois fornecedores; um responde pela planilha, outro digitado
    const cot = await chamar('adm', 'POST', `/solicitacoes/${sid}/cotacao`, {});
    const cid = cot.corpo.id;
    const f1 = (await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores`, { nome: 'Agro Um Ltda', documento: '11.222.333/0001-44' })).corpo.id;
    const f2 = (await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores`, { nome: 'Dois SA' })).corpo.id;
    const planilha = await chamar('adm', 'GET', `/cotacoes/${cid}/planilha?fornecedor=${f1}`);
    assert.equal(planilha.status, 200);
    // o fornecedor preenche: preço da linha de cada item e as condições
    const g = lerXlsx(planilha.corpo);
    const hi = g.findIndex((l) => (l || []).includes('Preço unitário'));
    g[hi + 1][5] = '8,50'; g[hi + 2][5] = 30;
    const rMoeda = g.findIndex((l) => l && typeof l[1] === 'string' && l[1].startsWith('Moeda'));
    g[rMoeda][2] = 'R$';
    g[rMoeda + 1][2] = 10;
    const devolvida = gerarXlsx(g);
    const lido = lerRespostaCotacao(devolvida);
    assert.equal(lido.marca, `COT:${cid}:${f1}`);
    assert.equal(lido.precos.length, 2);
    // planilha de outro fornecedor é recusada
    const errada = await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f2}/resposta`, { arquivo: { nome: 'c.xlsx', base64: devolvida.toString('base64') } });
    assert.equal(errada.status, 400);
    const lida = await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f1}/resposta`, { arquivo: { nome: 'c.xlsx', base64: devolvida.toString('base64') } });
    assert.equal(lida.status, 200);
    assert.equal(lida.corpo.precos.length, 2); // a tela preenche os campos com isto
    // salvar a janela vazia depois de ler a planilha não apaga os preços lidos
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f1}/resposta`, { precos: [], condicoes: {} })).status, 400);
    let dd = (await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.equal(dd.etapa, 'cotacao'); // um de dois respondeu: continua em cotação (o mapa é prévia)
    assert.equal(dd.cotacao.precos.filter((p) => p.fornecedor_id === f1).length, 2);
    // "Ler de novo" a planilha já anexada
    await db.query('DELETE FROM sup_cotacao_precos WHERE fornecedor_id = $1', [f1]);
    const anexo = dd.cotacao.anexos.find((x) => x.entidade_id === f1);
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f1}/resposta`, { anexo_id: anexo.id })).corpo.lidos, 2);
    dd = (await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.equal(dd.cotacao.precos.filter((p) => p.fornecedor_id === f1).length, 2);
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f2}/resposta`, {
      precos: [{ ordem: 1, preco_unitario: '9,00' }, { ordem: 2, preco_unitario: 25 }], condicoes: { moeda: 'R$', prazo_entrega_dias: 5, valor_desconto: '-1' } })).status, 400); // desconto negativo
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f2}/resposta`, {
      precos: [{ ordem: 1, preco_unitario: '9,00' }, { ordem: 2, preco_unitario: 25 }], condicoes: { moeda: 'R$', prazo_entrega_dias: 5, valor_desconto: '20,00' } })).status, 200);

    // cotação em imagem: sem a chave da IA só anexa; com a IA, lê e propõe o vínculo como no PDF
    const IA = require('../server/suprimentos/ia');
    const chaveAntes = process.env.ANTHROPIC_API_KEY; const lerAntes = IA.lerCotacaoIA;
    delete process.env.ANTHROPIC_API_KEY;
    const semIa = await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f2}/resposta`, { arquivo: { nome: 'foto.jpg', base64: Buffer.from('jpg').toString('base64') } });
    assert.equal(semIa.status, 200); assert.equal(semIa.corpo.pdf, null);
    process.env.ANTHROPIC_API_KEY = 'teste';
    IA.lerCotacaoIA = async () => ({ itens: [{ codigo: 'X9', descricao: 'qualquer', quantidade: 3, unidade: 'UN', preco_unitario: 7.5, total: 22.5 }], condicoes: { valor_frete: 12 }, pela_ia: true });
    try {
      const comIa = await chamar('adm', 'POST', `/cotacoes/${cid}/fornecedores/${f2}/resposta`, { arquivo: { nome: 'foto2.png', base64: Buffer.from('png').toString('base64') } });
      assert.equal(comIa.corpo.pdf.pela_ia, true); assert.equal(comIa.corpo.pdf.itens.length, 1); assert.equal(comIa.corpo.pdf.condicoes.valor_frete, 12);
      assert.equal((await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo.ia_leitura, true);
    } finally {
      IA.lerCotacaoIA = lerAntes;
      if (chaveAntes == null) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = chaveAntes;
    }

    // "Atualizar produtos": só o cadastro de produtos; de novo antes de 2 minutos não roda outra vez
    const atProd = await chamar('adm', 'POST', '/itens/atualizar', {});
    assert.deepEqual([atProd.status, atProd.corpo.produtos], [200, 1388]);
    assert.equal((await chamar('adm', 'POST', '/itens/atualizar', {})).corpo.recente, true);
    assert.equal(produtosAtualizados, 1);

    // sugestão de frete: % do frete destacado nas notas do mesmo fornecedor (raiz do CNPJ), sobre o valor dos itens
    await db.query("UPDATE sscrop_notas_compra SET fornecedor_cidade = 'Luís Eduardo Magalhães', fornecedor_uf = 'BA', valor_frete = 30, valor_produtos = 1000, frete_lido = 1 WHERE chave = 'NF1'");
    const sf = (await chamar('adm', 'GET', `/cotacoes/${cid}/fornecedores/${f1}/sugestao-frete?valor=2000`)).corpo;
    assert.deepEqual([sf.sugestao.nivel, sf.sugestao.pct, sf.sugestao.valor_sugerido, sf.cidade], ['fornecedor', 3, 60, 'Luís Eduardo Magalhães']);
    const sf2 = (await chamar('adm', 'GET', `/cotacoes/${cid}/fornecedores/${f2}/sugestao-frete?valor=2000`)).corpo;
    assert.equal(sf2.sugestao, null); // outro fornecedor, sem cidade conhecida

    let d = (await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.equal(d.etapa, 'mapa');
    assert.equal(d.cotacao.fornecedores.find((f) => f.id === f1).prazo_entrega_dias, 10);
    const sug = d.cotacao.mapa.sugestao.por_item;
    assert.equal(sug[1], f1);
    assert.equal(sug[2], f2);

    // escolhe a sugestão e gera os pedidos (um por fornecedor)
    await chamar('adm', 'POST', `/cotacoes/${cid}/escolhas`, { escolhas: Object.entries(sug).map(([ordem, fid]) => ({ ordem: Number(ordem), fornecedor_id: fid })) });
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${cid}/gerar-pedidos`, {})).corpo.pedidos, 2);
    d = (await chamar('apr', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.equal(d.etapa, 'aprovacao_pedido');
    const p1 = d.pedidos.find((p) => p.fornecedor_id === f1); // 100 × 8,50 = 850
    const p2 = d.pedidos.find((p) => p.fornecedor_id === f2); // 20 × 25 = 500, menos o desconto de 20 da proposta
    assert.equal(Number(p1.valor_total), 850);
    assert.deepEqual([Number(p2.valor_total), Number(p2.valor_desconto)], [480, 20]);
    // solicitação para imprimir (uso interno): dados, observações, itens e assinaturas
    const impSol = await chamar('sol', 'GET', `/solicitacoes/${sid}/imprimir`);
    assert.equal(impSol.status, 200);
    assert.match(impSol.corpo.toString(), /Solicitação de compra SC-\d{5}/);
    assert.match(impSol.corpo.toString(), /Glifosato[\s\S]*para o pivô 3/);
    assert.match(impSol.corpo.toString(), /Aprovada no sistema em/);
    assert.equal(p1.pode_aprovar, true);
    assert.equal((await chamar('adm', 'GET', `/pedidos/${p1.id}/imprimir`)).status, 403); // só imprime depois de aprovado
    assert.equal((await chamar('apr', 'POST', `/pedidos/${p1.id}/acao`, { acao: 'aprovar' })).status, 200);
    // pedido pelo cartão do Outlook (alçada de R$ 1.000 cobre os R$ 500)
    const mail = emails.filter((e) => e.para === 'apr@x.com' && e.assunto.includes(p2.codigo)).pop();
    assert.match(mail.html, /application\/adaptivecard\+json/);
    const tokOutlook = JSON.parse(mail.html.match(/<script type="application\/adaptivecard\+json">(.*?)<\/script>/s)[1]).actions[0];
    const corpoOk = JSON.parse(tokOutlook.body.replace('{{comentario.value}}', ''));
    const outlookPost = (auth, corpo) => fetch(`${base}/email-outlook`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: auth }, body: JSON.stringify(corpo) });
    assert.equal((await outlookPost('', corpoOk)).status, 401);
    assert.equal((await outlookPost('Bearer adm@x.com', corpoOk)).status, 403); // o link é do apr
    const semMotivo = await outlookPost('Bearer apr@x.com', { ...corpoOk, acao: 'reprovar', comentario: '' });
    assert.equal(semMotivo.status, 200); // 200 com o aviso: o Outlook só mostra a mensagem assim; nada é decidido
    assert.equal(semMotivo.headers.get('card-update-in-body'), null);
    assert.match(semMotivo.headers.get('card-action-status'), /motivo/);
    const okOutlook = await outlookPost('Bearer apr@x.com', corpoOk);
    assert.equal(okOutlook.status, 200);
    assert.equal(okOutlook.headers.get('card-update-in-body'), 'true');
    const decidido = await okOutlook.json();
    assert.match(decidido.body[0].items[0].text, /aprovado por apr@x.com/); // faixa da decisão em cima do quadro
    assert.equal(decidido.hideOriginalBody, true);
    assert.ok(JSON.stringify(decidido.body).includes('Total'));
    delete process.env.OUTLOOK_ORIGINATOR;
    delete process.env.OUTLOOK_CARTAO;
    // o histórico diz de onde veio cada decisão
    const hist = (await chamar('apr', 'GET', `/solicitacoes/${sid}`)).corpo.historico.map((h) => h.acao);
    assert.ok(hist.includes('Solicitação aprovada pelo e-mail no celular (iPhone · Safari)'));
    assert.ok(hist.some((h) => h.startsWith(`Pedido ${p1.codigo}`) && h.endsWith('aprovado pelo portal')));
    assert.ok(hist.some((h) => h.startsWith(`Pedido ${p2.codigo}`) && h.endsWith('aprovado pelo Outlook')));

    // NF: sugerida pelo CNPJ e anexada; com os dois pedidos faturados a solicitação conclui
    const notas = (await chamar('adm', 'GET', `/pedidos/${p1.id}/notas`)).corpo.notas;
    assert.equal(notas[0].chave, 'NF1');
    // com pedido aprovado não exclui (cancela o pedido); a outra (rascunho) exclui com confirmação
    assert.equal((await chamar('adm', 'POST', `/solicitacoes/${sid}/excluir`, { confirmacao: 'SC-00002' })).status, 403);
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${ap.corpo.id}/excluir`, { confirmacao: 'errado' })).status, 400);
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${ap.corpo.id}/excluir`, { confirmacao: 'sc-00001' })).status, 200);
    assert.equal((await chamar('sol', 'GET', `/solicitacoes/${ap.corpo.id}`)).status, 404);
    // pedidos aprovados: a solicitação já está concluída; a NF é anexada à parte
    const fim = (await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo.solicitacao;
    assert.equal(fim.status, 'concluida');
    // aprovador é o nome de quem decidiu (texto, a tela mostra direto); o vinculado vem em outro campo
    assert.equal(typeof fim.aprovador, 'string');
    assert.equal(fim.aprovador_vinculado?.nome !== undefined, true);
    const aprov = (await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos;
    assert.equal(aprov.length, 2);
    assert.ok(aprov.every((p) => !p.nota_chave));
    assert.equal((await chamar('adm', 'POST', `/pedidos/${p1.id}/nota`, { nota_chave: 'NF1' })).status, 200);
    const aprov2 = (await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos;
    assert.equal(aprov2.find((p) => p.id === p1.id).nota_numero, '123');
    const painel = (await chamar('sol', 'GET', '/painel')).corpo;
    assert.equal(painel.cards[0].etapa, 'concluida');
    const impresso = (await chamar('adm', 'GET', `/pedidos/${p1.id}/imprimir`)).corpo.toString();
    assert.ok(impresso.includes(p1.codigo));
    assert.ok(impresso.includes('apr@x.com')); // nome de quem aprovou (no teste o nome é o e-mail)
    assert.ok(impresso.includes('Aprovado no sistema em'));

    // fase 2: recebimento no almoxarifado (por item, parcial vale) e romaneio ao destino
    // quem recebe no CD e também confirma na fazenda (o perfil Almoxarife padrão agora só confirma na fazenda)
    const pCdFaz = await chamar('adm', 'POST', '/perfis', { nome: 'CD e fazenda', permissoes: ['solicitacoes.ver', 'pedidos_aprovados.ver', 'recebimento_cd.ver',
      'recebimento_cd.incluir', 'recebimento_cd.excluir', 'recebimento_fazenda.ver', 'recebimento_fazenda.incluir'] });
    assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: 'Almox', email: 'alm@x.com', senha: '123456', perfis: [pCdFaz.corpo.id] })).status, 200);
    assert.equal((await chamar('alm', 'POST', '/entrar', { email: 'alm@x.com', senha: '123456' })).status, 200);
    let log = (await chamar('alm', 'GET', '/logistica')).corpo;
    let lp = log.pedidos.find((p) => p.id === p1.id);
    assert.equal(lp.situacao, 'a_receber');
    assert.equal(lp.no_destino, false); // estoque sem ponto: precisa de envio
    const it1 = lp.saldos[0];
    // a observação do item da solicitação segue no pedido, no recebimento e no romaneio
    assert.equal(it1.observacao, 'para o pivô 3');
    assert.equal(lp.sol_observacao ?? null, (await chamar('alm', 'GET', `/solicitacoes/${sid}`)).corpo.solicitacao.observacao ?? null);
    assert.equal(it1.a_receber, 100);
    assert.equal((await chamar('sol', 'POST', `/pedidos/${p1.id}/recebimentos`, { itens: [{ ordem: it1.ordem, quantidade: 10 }] })).status, 403); // só almoxarife
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/recebimentos`, { itens: [{ ordem: it1.ordem, quantidade: 150 }] })).status, 400); // mais que o saldo
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/recebimentos`, { itens: [{ ordem: it1.ordem, quantidade: 60, divergencia: 'falta' }] })).status, 400); // divergência sem descrição
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/recebimentos`, { nota_numero: '123', itens: [{ ordem: it1.ordem, quantidade: '60', divergencia: 'falta', observacao: 'veio 60' }] })).status, 200);
    lp = (await chamar('alm', 'GET', '/logistica')).corpo.pedidos.find((p) => p.id === p1.id);
    assert.equal(lp.saldos[0].a_receber, 40);
    assert.equal(lp.saldos[0].no_almox, 60);
    assert.equal(lp.situacao, 'no_almox');
    assert.equal(lp.recebimentos[0].codigo, 'RC-00001');
    // romaneio: não manda mais que o saldo no almoxarifado
    assert.equal((await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: 70 }] })).status, 400);
    assert.equal((await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: 50 }] })).status, 400); // sem destinatário
    assert.equal((await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, destinatario_id: 'nao-existe', itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: 50 }] })).status, 400);
    const env = await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, motorista: 'João', veiculo: 'ABC1D23', destinatario: 'Zé da Fazenda', itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: '50' }] });
    assert.equal(env.corpo.alerta, null); // não é usuário do portal: sem alerta
    assert.equal(env.status, 200);
    assert.equal(env.corpo.codigo, 'RM-00001');
    lp = (await chamar('alm', 'GET', '/logistica')).corpo.pedidos.find((p) => p.id === p1.id);
    assert.deepEqual([lp.saldos[0].no_almox, lp.saldos[0].em_transito], [10, 50]);
    const rom = (await chamar('alm', 'GET', `/envios/${env.corpo.id}/romaneio`)).corpo.toString();
    assert.ok(rom.includes('obs.: para o pivô 3'));
    assert.ok(rom.includes('RM-00001') && rom.includes('João') && rom.includes('Recebimento no destino') && rom.includes('Destinatário') && rom.includes('Zé da Fazenda'));
    // cancelar devolve ao almoxarifado; outro romaneio chega e quem pediu confirma
    assert.equal((await chamar('alm', 'POST', `/envios/${env.corpo.id}/cancelar`, {})).status, 400); // sem motivo
    assert.equal((await chamar('alm', 'POST', `/envios/${env.corpo.id}/cancelar`, { motivo: 'caminhão quebrou' })).status, 200);
    lp = (await chamar('alm', 'GET', '/logistica')).corpo.pedidos.find((p) => p.id === p1.id);
    assert.equal(lp.saldos[0].no_almox, 60);
    // destinatário usuário do portal: alerta por e-mail, aviso no sino e pode confirmar a chegada
    // o destinatário (e quem confirma a chegada) é do almoxarifado: consulta ou solicitante não
    assert.equal((await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, destinatario_id: (await chamar('rec', 'GET', '/sessao')).corpo.usuario.id, itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: 60 }] })).status, 400);
    assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: 'Faz', email: 'faz@x.com', senha: '123456', papeis: ['almoxarife'] })).status, 200);
    assert.equal((await chamar('faz', 'POST', '/entrar', { email: 'faz@x.com', senha: '123456' })).status, 200);
    const idRec = (await chamar('faz', 'GET', '/sessao')).corpo.usuario.id;
    const env2 = await chamar('alm', 'POST', '/envios', { solicitacao_id: sid, destinatario_id: idRec, destinatario: 'ignorado', itens: [{ pedido_id: p1.id, ordem: it1.ordem, quantidade: 60 }] });
    assert.equal(env2.status, 200);
    assert.deepEqual([env2.corpo.destinatario, env2.corpo.alerta.ok], ['Faz', true]);
    const alerta = emails.filter((m) => m.para === 'faz@x.com' && m.assunto.includes('RM-00002')).pop();
    assert.ok(alerta && alerta.html.includes('a caminho') && alerta.html.includes(`sol=${sid}`));
    const sino = (await chamar('faz', 'GET', '/pendencias')).corpo.itens.find((x) => x.id === `rm-${env2.corpo.id}`);
    assert.deepEqual([sino.numero, sino.sol], ['RM-00002', sid]);
    assert.ok((await chamar('alm', 'GET', `/envios/${env2.corpo.id}/romaneio`)).corpo.toString().includes('Faz'));
    assert.ok(!JSON.stringify((await chamar('alm', 'GET', '/logistica')).corpo.envios).includes('faz@x.com')); // e-mail não vai para a tela
    assert.equal((await chamar('apr', 'POST', `/envios/${env2.corpo.id}/chegada`, {})).status, 403); // nem pediu, nem destinatário, nem almoxarife
    assert.equal((await chamar('rec', 'POST', `/envios/${env2.corpo.id}/chegada`, {})).status, 403); // consulta não confirma
    assert.equal((await chamar('sol', 'POST', `/envios/${env2.corpo.id}/chegada`, {})).status, 403); // quem pediu também não: é o almoxarifado
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, { itens: [{ linha: 1, quantidade: 61 }] })).status, 400); // almoxarifado passa da permissão (cai na conferência)
    // conferência na chegada: chegou menos sem divergência é recusado; com falta descrita, fica registrado
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, { itens: [{ linha: 1, quantidade: 58 }] })).status, 400);
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, { itens: [{ linha: 1, quantidade: 58, divergencia: 'falta' }] })).status, 400);
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, { itens: [{ linha: 1, quantidade: 61 }] })).status, 400); // mais que o enviado
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, { observacao: 'ok', itens: [{ linha: 1, quantidade: '58', divergencia: 'falta', observacao: '2 galões vazando' }] })).status, 200);
    assert.equal((await chamar('faz', 'POST', `/envios/${env2.corpo.id}/chegada`, {})).status, 409);
    const dl = (await chamar('sol', 'GET', `/solicitacoes/${sid}`)).corpo.logistica;
    const dp1 = dl.pedidos.find((p) => p.id === p1.id);
    assert.deepEqual([dp1.saldos[0].entregue, dp1.saldos[0].dif_chegada, dp1.saldos[0].em_transito, dp1.saldos[0].a_receber, dp1.situacao], [58, 2, 0, 40, 'parcial']);
    const ie = dl.envios.find((e) => e.id === env2.corpo.id).itens[0];
    assert.deepEqual([Number(ie.quantidade_recebida), ie.divergencia, ie.obs_chegada], [58, 'falta', '2 galões vazando']);
    assert.ok((await chamar('sol', 'GET', `/envios/${env2.corpo.id}/romaneio`)).corpo.toString().includes('2 galões vazando'));
    assert.deepEqual(dl.envios.map((e) => e.status).sort(), ['cancelado', 'entregue']);

    // o restante (40) o fornecedor entregou direto na fazenda: o almoxarife informa, quem pediu confirma lá (sem CD nem romaneio)
    const idSol = (await chamar('sol', 'GET', '/sessao')).corpo.usuario.id;
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, { confirmador_id: idSol })).status, 400); // quem pediu não é do almoxarifado
    assert.equal((await chamar('sol', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, { confirmador_id: idSol })).status, 403); // só o almoxarife informa
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, {})).status, 400); // sem quem confirma
    assert.equal((await chamar('sol', 'POST', `/pedidos/${p1.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: it1.ordem, quantidade: 40 }] })).status, 403); // ainda não foi informado
    const ef = await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, { confirmador_id: idRec, observacao: 'descarregado na sede' });
    assert.deepEqual([ef.status, ef.corpo.confirmador, ef.corpo.alerta.ok], [200, 'Faz', true]);
    assert.ok(emails.some((m) => m.para === 'faz@x.com' && m.assunto.includes('Confirmar recebimento na fazenda') && m.html.includes(`sol=${sid}`)));
    lp = (await chamar('alm', 'GET', '/logistica')).corpo.pedidos.find((p) => p.id === p1.id);
    assert.deepEqual([lp.fazenda_confirmador, lp.fazenda_obs], ['Faz', 'descarregado na sede']);
    assert.ok((await chamar('faz', 'GET', '/pendencias')).corpo.itens.some((x) => x.id === `faz-${p1.id}` && x.sol === sid));
    // desfazer volta a aguardar; informar de novo
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda/desfazer`, {})).status, 200);
    assert.ok(!(await chamar('faz', 'GET', '/pendencias')).corpo.itens.some((x) => x.id === `faz-${p1.id}`));
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, { confirmador_id: idRec })).status, 200);
    assert.equal((await chamar('apr', 'POST', `/pedidos/${p1.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: it1.ordem, quantidade: 40 }] })).status, 403); // não é quem confirma
    assert.equal((await chamar('sol', 'POST', `/pedidos/${p1.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: it1.ordem, quantidade: 40 }] })).status, 403); // quem pediu não confirma
    assert.equal((await chamar('faz', 'POST', `/pedidos/${p1.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: it1.ordem, quantidade: 40 }] })).status, 200);
    lp = (await chamar('alm', 'GET', '/logistica')).corpo.pedidos.find((p) => p.id === p1.id);
    assert.deepEqual([lp.saldos[0].a_receber, lp.saldos[0].no_almox, lp.saldos[0].recebida_fazenda, lp.saldos[0].entregue, lp.situacao, lp.fazenda_confirmador_id],
      [0, 0, 40, 98, 'entregue', null]);
    assert.ok(!(await chamar('faz', 'GET', '/pendencias')).corpo.itens.some((x) => x.id === `faz-${p1.id}`));
    assert.ok((await chamar('sol', 'GET', `/solicitacoes/${sid}`)).corpo.historico.some((h) => /Recebido direto na fazenda/.test(h.acao)));
    assert.equal((await chamar('alm', 'POST', `/pedidos/${p1.id}/entrega-fazenda`, { confirmador_id: idRec })).status, 409); // nada mais a receber

    // item sem fornecedor: "não tem" na planilha; ao gerar os pedidos, cada um é recotado ou retirado (nunca some)
    const s3 = (await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true,
      itens: [{ descricao: 'Filtro', unidade: 'UN', quantidade: 2 }, { descricao: 'Correia', unidade: 'UN', quantidade: 1 }, { descricao: 'Rolamento', unidade: 'UN', quantidade: 4 }] })).corpo.id;
    assert.equal((await chamar('adm', 'POST', `/solicitacoes/${s3}/acao`, { acao: 'aprovar' })).status, 200);
    const c3 = (await chamar('adm', 'POST', `/solicitacoes/${s3}/cotacao`, {})).corpo.id;
    // anexo do mapa: fica com a cotação e aparece no detalhe
    assert.equal((await chamar('adm', 'POST', '/anexos', { entidade: 'cotacao', entidade_id: c3, arquivo: { nome: 'justificativa.pdf', tipo: 'application/pdf', base64: Buffer.from('%PDF-1').toString('base64') } })).status, 200);
    assert.deepEqual((await chamar('adm', 'GET', `/solicitacoes/${s3}`)).corpo.cotacao.anexos_mapa.map((a) => a.nome), ['justificativa.pdf']);
    const g1 = (await chamar('adm', 'POST', `/cotacoes/${c3}/fornecedores`, { nome: 'Peças Um' })).corpo.id;
    const g2 = (await chamar('adm', 'POST', `/cotacoes/${c3}/fornecedores`, { nome: 'Peças Dois' })).corpo.id;
    const pl = lerXlsx((await chamar('adm', 'GET', `/cotacoes/${c3}/planilha?fornecedor=${g1}`)).corpo);
    const h3 = pl.findIndex((l) => (l || []).includes('Preço unitário'));
    const cs = pl[h3].indexOf('Situação');
    assert.ok(cs > 0);
    pl[h3 + 1][5] = 40; pl[h3 + 2][cs] = 'Não tem'; pl[h3 + 3][5] = 15; pl[h3 + 3][cs] = 'Similar';
    const r3 = await chamar('adm', 'POST', `/cotacoes/${c3}/fornecedores/${g1}/resposta`, { arquivo: { nome: 'c.xlsx', base64: gerarXlsx(pl).toString('base64') } });
    assert.equal(r3.status, 200);
    assert.deepEqual(r3.corpo.precos.map((x) => [x.ordem, x.situacao]), [[1, null], [2, 'nao_tem'], [3, 'similar']]);
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${c3}/fornecedores/${g2}/resposta`, {
      precos: [{ ordem: 1, preco_unitario: 45 }, { ordem: 2, situacao: 'nao_tem' }], condicoes: { moeda: 'R$' } })).status, 200);
    const m3 = (await chamar('adm', 'GET', `/solicitacoes/${s3}`)).corpo.cotacao.mapa;
    assert.deepEqual(m3.linhas.find((l) => l.item.ordem === 2).nao_tem.sort(), [g1, g2].sort());
    assert.equal(m3.linhas.find((l) => l.item.ordem === 3).ofertas[0].similar, true);
    assert.equal(m3.fornecedores.find((f) => f.id === g2).total_equalizado_brl, 90 + 60); // + rolamento pelo preço do outro
    await chamar('adm', 'POST', `/cotacoes/${c3}/escolhas`, { escolhas: [{ ordem: 1, fornecedor_id: g1 }] });
    const sem = await chamar('adm', 'POST', `/cotacoes/${c3}/gerar-pedidos`, {});
    assert.equal(sem.status, 409);
    assert.deepEqual(sem.corpo.pendentes.map((x) => x.ordem), [2, 3]);
    assert.equal((await chamar('adm', 'POST', `/cotacoes/${c3}/gerar-pedidos`, { pendentes: [{ ordem: 2, destino: 'retirar' }, { ordem: 3, destino: 'recotar' }] })).status, 409); // retirar sem motivo
    const ger = await chamar('adm', 'POST', `/cotacoes/${c3}/gerar-pedidos`, { pendentes: [{ ordem: 2, destino: 'retirar', motivo: 'Fora de linha' }, { ordem: 3, destino: 'recotar' }] });
    assert.equal(ger.status, 200);
    assert.deepEqual([ger.corpo.pedidos, ger.corpo.retirados], [1, 1]);
    const d3 = (await chamar('adm', 'GET', `/solicitacoes/${s3}`)).corpo;
    assert.deepEqual(d3.itens.map((i) => i.situacao), [null, 'retirado', 'recotado']);
    assert.equal(d3.itens[1].situacao_motivo, 'Fora de linha');
    assert.equal(d3.itens[2].situacao_motivo, `na ${ger.corpo.recotacao.numero}`);
    const dr = (await chamar('adm', 'GET', `/solicitacoes/${ger.corpo.recotacao.id}`)).corpo;
    assert.equal(dr.solicitacao.status, 'aprovada'); // já aprovada: vai direto para "Aguardando cotação"
    assert.equal(dr.solicitacao.origem_numero, d3.solicitacao.codigo);
    assert.deepEqual(dr.itens.map((i) => [i.descricao, Number(i.quantidade)]), [['Rolamento', 4]]);
    assert.ok(dr.historico.some((h) => /recotar 1 item/.test(h.acao)));
    const mapaPdf = (await chamar('adm', 'GET', `/cotacoes/${c3}/mapa`)).corpo.toString();
    assert.match(mapaPdf, /Itens fora da compra/); // retirado e recotado saem das linhas do mapa
    assert.match(mapaPdf, /retirado: Fora de linha/);
    await db.query("UPDATE sup_cotacao_fornecedores SET frete = 'FOB', valor_frete = 150 WHERE id = (SELECT MIN(id) FROM sup_cotacao_fornecedores WHERE cotacao_id = $1)", [c3]);
    const comFrete = (await chamar('adm', 'GET', `/cotacoes/${c3}/mapa`)).corpo.toString();
    assert.match(comFrete, /<tr class="fretes">.*class="n fr[^"]*">Frete FOB <span class="frv">R\$ 150,00/s); // linha própria, destacada

    // mais de um comprador: pela categoria dos itens ou quem abrir primeiro; o gestor de compras troca
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema) VALUES (500, 'PEÇAS', 1, 1, 'I')`);
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, categoria_id, e_categoria, ativo, tipo_sistema) VALUES (501, 'FILTRO DE AR', 500, 0, 1, 'I')`);
    for (const [email, papeis] of [['cp1@x.com', ['comprador']], ['cp2@x.com', ['comprador']], ['gst@x.com', ['gestor_compras']]]) {
      assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: email.split('@')[0], email, senha: '123456', papeis })).status, 200);
      assert.equal((await chamar(email.split('@')[0], 'POST', '/entrar', { email, senha: '123456' })).status, 200);
    }
    const dist = (await chamar('adm', 'GET', '/distribuicao')).corpo;
    assert.equal(dist.modo, 'primeiro'); // padrão
    assert.equal(dist.categorias.find((c) => c.id === 500).n_itens, 1);
    const id1 = dist.compradores.find((x) => x.nome === 'cp1').id;
    const id2 = dist.compradores.find((x) => x.nome === 'cp2').id;
    assert.ok(!dist.compradores.some((x) => x.nome === 'gst'));
    assert.equal((await chamar('gst', 'GET', '/distribuicao')).status, 403); // configuração: só o administrador
    assert.equal((await chamar('adm', 'POST', '/distribuicao', { modo: 'categoria', regras: [{ categoria_id: 500, usuario_id: 'nao-e-comprador' }] })).status, 400);
    assert.equal((await chamar('adm', 'POST', '/distribuicao', { modo: 'categoria', regras: [{ categoria_id: 500, usuario_id: id1 }] })).status, 200);
    const s4 = (await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true, itens: [{ item_id: 501, descricao: 'FILTRO DE AR', quantidade: 2 }] })).corpo.id;
    assert.equal((await chamar('adm', 'POST', `/solicitacoes/${s4}/acao`, { acao: 'aprovar' })).status, 200);
    let d4 = (await chamar('cp1', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.equal(d4.solicitacao.comprador, 'cp1');
    assert.ok(d4.historico.some((h) => /Encaminhada ao comprador cp1/.test(h.acao)));
    const acaoDe = async (quem, sid) => (await chamar(quem, 'GET', '/painel')).corpo.cards.find((c) => c.id === sid).acao;
    assert.equal(await acaoDe('cp1', s4), 'Abrir a cotação');
    assert.equal(await acaoDe('cp2', s4), null);
    assert.equal((await chamar('cp2', 'POST', `/solicitacoes/${s4}/cotacao`, {})).status, 409);
    const c4 = (await chamar('cp1', 'POST', `/solicitacoes/${s4}/cotacao`, {})).corpo.id;
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores`, { nome: 'Forn' })).status, 403);
    // troca: só o gestor de compras
    assert.equal((await chamar('cp1', 'POST', `/solicitacoes/${s4}/comprador`, { usuario_id: id2 })).status, 403);
    assert.equal((await chamar('gst', 'POST', `/solicitacoes/${s4}/comprador`, { usuario_id: 'outro' })).status, 400);
    assert.equal((await chamar('gst', 'GET', `/solicitacoes/${s4}`)).corpo.compradores.some((x) => x.id === id2), true);
    assert.equal((await chamar('gst', 'POST', `/solicitacoes/${s4}/comprador`, { usuario_id: id2, motivo: 'férias' })).status, 200);
    const fpdf = (await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores`, { nome: 'Forn' })).corpo.id;
    // cotação no PDF do fornecedor: lida na hora, com o vínculo proposto; os preços só entram ao salvar
    const linhaPdf = [[45, 417, '10'], [70, 417, 'FA-9921'], [141, 417, '2'], [153, 417, 'UN'], [189, 417, 'FILTRO AR MOTOR'], [437, 417, '45,00'], [523, 417, '90,00']];
    const up = await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores/${fpdf}/resposta`, { arquivo: { nome: 'proposta.pdf', base64: pdfDeTexto(linhaPdf).toString('base64') } });
    assert.equal(up.status, 200);
    assert.deepEqual(up.corpo.pdf.itens.map((i) => [i.codigo, i.descricao, i.preco_unitario]), [['FA-9921', 'FILTRO AR MOTOR', 45]]);
    assert.equal(up.corpo.pdf.vinculos[1].linha, 0);
    let dpdf = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.equal(dpdf.cotacao.fornecedores.find((x) => x.id === fpdf).respondeu, 0); // só anexado
    assert.ok(dpdf.cotacao.anexos.some((x) => x.entidade_id === fpdf && x.nome === 'proposta.pdf'));
    // remover um arquivo da resposta: só o comprador da cotação, só arquivo deste fornecedor
    const extra = (await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores/${fpdf}/resposta`, { arquivo: { nome: 'repetido.pdf', base64: pdfDeTexto(linhaPdf).toString('base64') } }));
    assert.equal(extra.status, 200);
    const idRep = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo.cotacao.anexos.find((x) => x.nome === 'repetido.pdf').id;
    assert.equal((await chamar('cp2', 'DELETE', `/cotacoes/${c4}/fornecedores/${fpdf}/anexos/nao-existe`)).status, 404);
    assert.equal((await chamar('cp2', 'DELETE', `/cotacoes/${c4}/fornecedores/${fpdf}/anexos/${idRep}`)).status, 200);
    const depoisRem = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.ok(!depoisRem.cotacao.anexos.some((x) => x.id === idRep));
    assert.ok(depoisRem.cotacao.anexos.some((x) => x.nome === 'proposta.pdf'));
    assert.ok(depoisRem.historico.some((h) => /Arquivo removido da resposta de Forn: repetido\.pdf/.test(h.acao)));
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores/${fpdf}/resposta`, { precos: [{ ordem: 1, preco_unitario: '45,00', marca: 'FA-9921' }], condicoes: { moeda: 'R$' },
      vinculos: [{ ordem: 1, codigo_fornecedor: 'FA-9921', descricao_fornecedor: 'FILTRO AR MOTOR' }] })).status, 200);
    dpdf = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.ok(dpdf.historico.some((h) => /Preços de Forn \(lidos do PDF do fornecedor\)/.test(h.acao)));
    // ler de novo: agora pelo de-para salvo
    const anexoPdf = dpdf.cotacao.anexos.find((x) => x.nome === 'proposta.pdf');
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/fornecedores/${fpdf}/resposta`, { anexo_id: anexoPdf.id })).corpo.pdf.vinculos[1].como, 'depara');
    // a direção não autoriza o item: sai do mapa e do pedido, com o motivo; dá para autorizar de novo
    await chamar('cp2', 'POST', `/cotacoes/${c4}/escolhas`, { escolhas: [{ ordem: 1, fornecedor_id: fpdf }] });
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/itens/1/autorizacao`, { autorizado: false })).status, 400); // sem motivo
    assert.equal((await chamar('cp1', 'POST', `/cotacoes/${c4}/itens/1/autorizacao`, { autorizado: false, motivo: 'x' })).status, 403); // não é o comprador
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/itens/1/autorizacao`, { autorizado: false, motivo: 'Valor acima do orçamento' })).status, 200);
    let dna = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.equal(dna.cotacao.mapa.linhas.length, 0);
    assert.deepEqual(dna.cotacao.mapa.fora.map((x) => [x.situacao, x.motivo]), [['nao_autorizado', 'Valor acima do orçamento']]);
    assert.equal(dna.cotacao.precos.some((p) => Number(p.escolhido)), false); // a escolha do item saiu
    assert.ok(dna.historico.some((h) => /Item 1 não autorizado/.test(h.acao) && h.comentario === 'Valor acima do orçamento'));
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/gerar-pedidos`, {})).status, 400); // nada a comprar
    assert.match((await chamar('cp2', 'GET', `/cotacoes/${c4}/mapa`)).corpo.toString(), /Itens fora da compra.*não autorizado: Valor acima do orçamento/s);
    assert.equal((await chamar('cp2', 'POST', `/cotacoes/${c4}/itens/1/autorizacao`, { autorizado: true })).status, 200);
    dna = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.deepEqual([dna.cotacao.mapa.linhas.length, dna.cotacao.mapa.fora.length, dna.itens[0].situacao], [1, 0, null]);
    assert.equal((await chamar('cp1', 'POST', `/cotacoes/${c4}/fornecedores`, { nome: 'Outro' })).status, 403);
    d4 = (await chamar('cp2', 'GET', `/solicitacoes/${s4}`)).corpo;
    assert.equal(d4.cotacao.comprador_id, id2);
    assert.ok(d4.historico.some((h) => h.acao === 'Comprador alterado de cp1 para cp2' && h.comentario === 'férias'));
    // quem abrir primeiro: fila livre até um comprador abrir a cotação
    assert.equal((await chamar('adm', 'POST', '/distribuicao', { modo: 'primeiro', regras: [{ categoria_id: 500, usuario_id: id1 }] })).status, 200);
    const s5 = (await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true, itens: [{ item_id: 501, descricao: 'FILTRO DE AR', quantidade: 1 }] })).corpo.id;
    assert.equal((await chamar('adm', 'POST', `/solicitacoes/${s5}/acao`, { acao: 'aprovar' })).status, 200);
    assert.deepEqual([await acaoDe('cp1', s5), await acaoDe('cp2', s5)], ['Abrir a cotação', 'Abrir a cotação']);
    assert.equal((await chamar('cp2', 'POST', `/solicitacoes/${s5}/cotacao`, {})).status, 200);
    assert.deepEqual([await acaoDe('cp1', s5), await acaoDe('cp2', s5)], [null, 'Lançar as propostas']);
    assert.ok((await chamar('cp2', 'GET', `/solicitacoes/${s5}`)).corpo.historico.some((h) => /cp2 assumiu a compra/.test(h.acao)));

    // cadeia do pedido: apr aprova até R$ 1.000; acima disso segue ao superior (dir, sem superior: aprova qualquer valor)
    assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: 'Diretor', email: 'dir@x.com', senha: '123456', papeis: ['aprovador_pedido'] })).status, 200);
    assert.equal((await chamar('dir', 'POST', '/entrar', { email: 'dir@x.com', senha: '123456' })).status, 200);
    const idDir = await idDe('dir@x.com');
    assert.equal((await salvarUsuario('apr@x.com', { superior_id: idDir })).status, 200);
    assert.equal((await salvarUsuario('dir@x.com', { superior_id: idApr })).status, 400); // ciclo
    await query(`INSERT INTO sup_pedidos (id, numero, solicitacao_id, fornecedor, moeda, valor_total, valor_brl, status, aprovador_atual_id, criado_em)
      VALUES ('pc-cadeia', 900, '${sid}', 'Trator Peças', 'R$', 5000, 5000, 'em_aprovacao', '${idApr}', '2099-01-01')`);
    let dc = (await chamar('apr', 'GET', `/solicitacoes/${sid}`)).corpo.pedidos.find((x) => x.id === 'pc-cadeia');
    assert.deepEqual([dc.pode_aprovar, dc.cadeia.map((x) => x.nome)], [true, ['apr@x.com', 'Diretor']]);
    assert.equal((await chamar('dir', 'POST', '/pedidos/pc-cadeia/acao', { acao: 'aprovar' })).status, 403); // ainda não é a vez dele
    const antesDir = emails.length;
    const ap1 = await chamar('apr', 'POST', '/pedidos/pc-cadeia/acao', { acao: 'aprovar' });
    assert.deepEqual([ap1.status, ap1.corpo.proximo.nome], [200, 'Diretor']);
    assert.deepEqual(emails.slice(antesDir).map((e) => e.para), ['dir@x.com']); // o superior recebe o e-mail
    dc = (await chamar('dir', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.deepEqual([dc.pedidos.find((x) => x.id === 'pc-cadeia').status, dc.pedidos.find((x) => x.id === 'pc-cadeia').cadeia.map((x) => x.nome)], ['em_aprovacao', ['Diretor']]);
    assert.ok(dc.historico.some((h) => /PC-00900 .* passa da alçada \(até R\$ 1\.000,00\), segue para Diretor/.test(h.acao)));
    assert.equal((await chamar('apr', 'POST', '/pedidos/pc-cadeia/acao', { acao: 'aprovar' })).status, 403); // já passou dele
    assert.equal((await chamar('dir', 'POST', '/pedidos/pc-cadeia/acao', { acao: 'aprovar' })).status, 200); // topo: aprova
    dc = (await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo;
    assert.equal(dc.pedidos.find((x) => x.id === 'pc-cadeia').status, 'aprovado');
    // o administrador decide no lugar do aprovador da vez (fica no histórico)
    await query(`INSERT INTO sup_pedidos (id, numero, solicitacao_id, fornecedor, moeda, valor_total, valor_brl, status, aprovador_atual_id, criado_em)
      VALUES ('pc-cadeia2', 901, '${sid}', 'Trator Peças', 'R$', 5000, 5000, 'em_aprovacao', '${idApr}', '2099-01-01')`);
    assert.equal((await chamar('adm', 'POST', '/pedidos/pc-cadeia2/acao', { acao: 'aprovar' })).corpo.proximo, null);
    assert.ok((await chamar('adm', 'GET', `/solicitacoes/${sid}`)).corpo.historico.some((h) => /PC-00901 .* aprovado pelo portal.*\(no lugar de apr@x\.com\)/.test(h.acao)));

    // pedido direto: compra feita fora do fluxo, registrada pela nota; responsável pela compra cadastrado no campo
    await query(`INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, valor_total)
      VALUES ('NF9', 'nfe', '9001', '2099-01-05', 'AUTO PECAS CENTRO LTDA', '55.666.777/0001-88', 350)`);
    await query(`INSERT INTO sscrop_notas_itens (chave, nota_chave, n_item, codigo, descricao, unidade, quantidade, valor_unitario, valor_total)
      VALUES ('NF9-1', 'NF9', 1, 'B-77', 'BATERIA 150AH', 'UN', 2, 175, 350)`);
    assert.equal((await chamar('sol', 'GET', '/responsaveis-compra')).status, 403); // só o comprador
    assert.equal((await chamar('adm', 'POST', '/responsaveis-compra', { nome: ' ' })).status, 400);
    const rc = (await chamar('adm', 'POST', '/responsaveis-compra', { nome: 'José da Oficina' })).corpo;
    assert.equal((await chamar('adm', 'POST', '/responsaveis-compra', { nome: 'jose da oficina' })).corpo.id, rc.id); // mesmo nome: não duplica
    assert.deepEqual((await chamar('adm', 'GET', '/responsaveis-compra')).corpo.responsaveis.map((x) => x.nome), ['José da Oficina']);
    const achadas = (await chamar('adm', 'GET', '/notas-busca?q=9001')).corpo.notas;
    assert.deepEqual(achadas.map((n) => [n.chave, n.pedido]), [['NF9', null]]);
    assert.equal(atualizacoesNotas, 0); // achou no banco: não vai à SSCrop
    assert.deepEqual((await chamar('adm', 'GET', '/notas-busca?q=665906')).corpo.notas.map((n) => n.chave), ['NF-NOVA']); // puxou as recentes
    assert.equal((await chamar('adm', 'GET', '/notas-busca?q=naoexiste')).corpo.notas.length, 0);
    assert.equal(atualizacoesNotas, 1); // no máximo a cada 2 min
    const D = { tipo: 'estoque', ponto_estoque_id: 1 }; // destino do pedido direto
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', ...D })).status, 400); // sem responsável
    assert.match((await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id })).corpo.error, /destino/); // sem destino
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id, tipo: 'aplicacao' })).status, 400); // sem máquina
    // produto da SSCrop em cada item da nota: obrigatório (a categoria do item vem dele)
    const semProd = await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id, tipo: 'aplicacao', imobilizado_id: 197708 });
    assert.deepEqual([semProd.status, semProd.corpo.error], [400, 'Escolha o produto da SSCrop em cada item da nota (1 sem produto).']);
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id, tipo: 'aplicacao', imobilizado_id: 197708, produtos: [500] })).status, 400); // categoria não é produto
    assert.equal((await chamar('adm', 'GET', '/notas/NF9')).corpo.itens[0].produto, null); // sem de-para ainda
    const pd = await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id, observacao: 'Trator parado na lavoura', tipo: 'aplicacao', imobilizado_id: 197708, produtos: [501] });
    assert.equal(pd.status, 200);
    // a próxima nota deste fornecedor já sugere o produto (de-para pelo código do fornecedor)
    assert.deepEqual((await chamar('adm', 'GET', '/notas/NF9')).corpo.itens[0].produto, { id: 501, nome: 'FILTRO DE AR', categoria: 'PEÇAS', unidade: null });
    // clicar no pedido direto: cabeçalho, destino (máquina) e itens da nota
    const dpd = (await chamar('adm', 'GET', `/pedidos/${pd.corpo.id}/detalhe`)).corpo;
    assert.deepEqual([dpd.pedido.tipo, dpd.pedido.imobilizado_codigo, dpd.itens[0].descricao, dpd.itens[0].produto.nome, dpd.pode_editar], ['aplicacao', 'IMOB0036', 'BATERIA 150AH', 'FILTRO DE AR', true]);
    assert.match(dpd.pedido.destino, /Aplicação direta · IMOB0036/);
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { nota_chave: 'NF9', responsavel_id: rc.id, produtos: [501], ...D })).status, 409); // nota já usada
    assert.equal((await chamar('adm', 'GET', '/notas-busca?q=9001')).corpo.notas[0].pedido, pd.corpo.codigo);
    let apr = (await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos;
    const vd = apr.find((x) => x.id === pd.corpo.id);
    assert.deepEqual([vd.direto, vd.status, vd.responsavel, vd.fornecedor, Number(vd.valor_total), vd.nota_numero, vd.solicitacao], [true, 'faturado', 'José da Oficina', 'AUTO PECAS CENTRO LTDA', 350, '9001', null]);
    const impD = (await chamar('adm', 'GET', `/pedidos/${pd.corpo.id}/imprimir`)).corpo.toString();
    assert.match(impD, /pedido direto · responsável pela compra: <b>José da Oficina<\/b>/);
    assert.match(impD, /BATERIA 150AH/);
    // digitado antes da nota chegar: fica aprovado, sem NF; a nota é ligada depois
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { responsavel_id: rc.id, fornecedor: 'Borracharia Silva', itens: [], ...D })).status, 400);
    assert.match((await chamar('adm', 'POST', '/pedidos-diretos', { responsavel_id: rc.id, fornecedor: 'Borracharia Silva', itens: [{ descricao: 'Conserto de pneu', quantidade: '2', preco_unitario: '60,00' }], ...D })).corpo.error, /produto da SSCrop/);
    const pm = await chamar('adm', 'POST', '/pedidos-diretos', { responsavel_id: rc.id, fornecedor: 'Borracharia Silva', itens: [{ item_id: 501, descricao: 'Conserto de pneu', quantidade: '2', preco_unitario: '60,00' }], ...D });
    apr = (await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos;
    assert.deepEqual([apr.find((x) => x.id === pm.corpo.id).status, Number(apr.find((x) => x.id === pm.corpo.id).valor_total)], ['aprovado', 120]);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pm.corpo.id}/nota`, { nota_chave: 'NF9' })).status, 409); // a NF9 já está no outro pedido direto
    // cancelar o direto (com motivo) libera a nota; pedido aprovado só o administrador cancela
    assert.equal((await chamar('cp1', 'POST', `/pedidos/${pd.corpo.id}/acao`, { acao: 'cancelar', comentario: 'x' })).status, 403);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pd.corpo.id}/acao`, { acao: 'cancelar' })).status, 400);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pd.corpo.id}/acao`, { acao: 'cancelar', comentario: 'lançado em duplicidade' })).status, 200);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pm.corpo.id}/nota`, { nota_chave: 'NF9' })).status, 200);
    assert.ok(!(await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos.some((x) => x.id === pd.corpo.id));
    // desativar o responsável: some da lista, o pedido continua com o nome
    assert.equal((await chamar('adm', 'POST', `/responsaveis-compra/${rc.id}`, { ativo: false })).status, 200);
    assert.equal((await chamar('adm', 'POST', '/pedidos-diretos', { responsavel_id: rc.id, fornecedor: 'X', itens: [{ item_id: 501, quantidade: 1, preco_unitario: 1 }], ...D })).status, 400);
    assert.equal((await chamar('adm', 'GET', '/pedidos-aprovados')).corpo.pedidos.find((x) => x.id === pm.corpo.id).responsavel, 'José da Oficina');
    // pedido direto antigo (sem produto): liga o item ao produto da SSCrop depois
    await query(`UPDATE sup_pedido_itens SET item_id = NULL WHERE pedido_id = '${pm.corpo.id}'`);
    assert.equal((await chamar('sol', 'POST', `/pedidos/${pm.corpo.id}/produtos`, { itens: [{ ordem: 1, item_id: 501 }] })).status, 403);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pm.corpo.id}/produtos`, { itens: [{ ordem: 1, item_id: 500 }] })).status, 400);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pm.corpo.id}/produtos`, { itens: [{ ordem: 1, item_id: 501 }] })).status, 200);
    assert.equal((await chamar('adm', 'GET', `/pedidos/${pm.corpo.id}/detalhe`)).corpo.itens[0].produto.id, 501);
    // recebimento e envio: o pedido direto chega no CD (ou direto na fazenda) e vai por romaneio, como o da solicitação
    let lg = (await chamar('adm', 'GET', '/logistica')).corpo.pedidos.find((x) => x.id === pm.corpo.id);
    assert.deepEqual([lg.direto, lg.no_destino, lg.solicitacao, lg.situacao, lg.destino], [true, false, null, 'a_receber', 'Pedido direto · Estoque']);
    // acertar o destino do pedido direto (ex.: lançado antes do campo existir)
    assert.equal((await chamar('sol', 'POST', `/pedidos/${pm.corpo.id}/destino`, { tipo: 'aplicacao', imobilizado_id: 197708 })).status, 403);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pm.corpo.id}/destino`, { tipo: 'aplicacao', imobilizado_id: 197708 })).status, 200);
    assert.match((await chamar('adm', 'GET', `/pedidos/${pm.corpo.id}/detalhe`)).corpo.pedido.destino, /Aplicação direta · IMOB0036/);
    const pc1 = await chamar('cp1', 'POST', '/responsaveis-compra', { nome: 'Maria' });
    const pdc = await chamar('cp1', 'POST', '/pedidos-diretos', { responsavel_id: pc1.corpo.id, fornecedor: 'Casa do Parafuso', fazenda_id: 1, itens: [{ item_id: 501, quantidade: 10, preco_unitario: 1 }], ...D });
    // quem pediu não recebe; o comprador recebe no CD, mas na fazenda (destino final) só o almoxarifado
    assert.equal((await chamar('sol', 'POST', `/pedidos/${pdc.corpo.id}/recebimentos`, { itens: [{ ordem: 1, quantidade: 10 }] })).status, 403);
    assert.equal((await chamar('cp1', 'POST', `/pedidos/${pdc.corpo.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: 1, quantidade: 10 }] })).status, 403);
    // 6 chegam no CD (o comprador dá entrada) e vão por romaneio (sem solicitação: pelo pedido); 4 o fornecedor entregou direto na fazenda
    assert.equal((await chamar('cp1', 'POST', `/pedidos/${pdc.corpo.id}/recebimentos`, { local: 'cd', itens: [{ ordem: 1, quantidade: 6 }] })).status, 200);
    lg = (await chamar('adm', 'GET', '/logistica')).corpo.pedidos.find((x) => x.id === pdc.corpo.id);
    assert.deepEqual([lg.situacao, lg.saldos[0].no_almox, lg.saldos[0].a_receber, lg.recebimentos[0].recebedor], ['no_almox', 6, 4, 'cp1']);
    assert.equal((await chamar('adm', 'POST', '/envios', { itens: [{ pedido_id: pdc.corpo.id, ordem: 1, quantidade: 1 }] })).status, 400); // sem solicitação nem pedido
    const rmd = await chamar('cp1', 'POST', '/envios', { pedido_id: pdc.corpo.id, destinatario: 'Zé do almoxarifado', itens: [{ pedido_id: pdc.corpo.id, ordem: 1, quantidade: 6 }] });
    assert.equal(rmd.status, 200);
    assert.ok((await chamar('adm', 'GET', `/envios/${rmd.corpo.id}/romaneio`)).corpo.toString().includes('pedido direto'));
    assert.equal((await chamar('cp1', 'POST', `/envios/${rmd.corpo.id}/chegada`, {})).status, 403);
    assert.equal((await chamar('adm', 'POST', `/envios/${rmd.corpo.id}/chegada`, {})).status, 200);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pdc.corpo.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: 1, quantidade: 3, divergencia: 'falta' }] })).status, 400); // divergência sem descrição
    assert.equal((await chamar('adm', 'POST', `/pedidos/${pdc.corpo.id}/recebimentos`, { local: 'fazenda', itens: [{ ordem: 1, quantidade: 4 }] })).status, 200);
    lg = (await chamar('adm', 'GET', '/logistica')).corpo.pedidos.find((x) => x.id === pdc.corpo.id);
    assert.deepEqual([lg.situacao, lg.saldos[0].entregue], ['entregue', 10]);
    // consulta dos pedidos diretos: todos, inclusive entregues e cancelados; a janela traz a ciência do recebimento
    const dirs = (await chamar('adm', 'GET', '/pedidos-diretos')).corpo.pedidos;
    const sit = (id) => dirs.find((x) => x.id === id)?.situacao;
    assert.deepEqual([sit(pdc.corpo.id), sit(pd.corpo.id), sit(pm.corpo.id)], ['entregue', 'cancelado', 'a_receber']);
    assert.equal(dirs.find((x) => x.id === pd.corpo.id).motivo, 'lançado em duplicidade');
    assert.equal(dirs.find((x) => x.id === pdc.corpo.id).recebimentos.length, 2);
    const jd = (await chamar('cp1', 'GET', `/pedidos/${pdc.corpo.id}/detalhe`)).corpo;
    assert.deepEqual([jd.pedido.situacao, jd.pedido.saldos[0].entregue, jd.pedido.recebimentos[0].recebedor, jd.pode_receber, jd.itens.length], ['entregue', 10, 'cp1', false, 1]);
    assert.equal((await chamar('adm', 'GET', `/pedidos/${pd.corpo.id}/detalhe`)).corpo.pedido.situacao, 'cancelado'); // cancelado também abre
    assert.equal((await chamar('adm', 'GET', `/pedidos/${pm.corpo.id}/detalhe`)).corpo.pode_receber, true);
    assert.equal((await chamar('sol', 'GET', '/pedidos-diretos')).status, 200); // quem vê os pedidos aprovados vê os diretos

    // aprovar recusando itens: o restante segue; os recusados ficam marcados com o motivo e não vão para a cotação
    const tres = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true,
      itens: [{ descricao: 'Item A', quantidade: 1 }, { descricao: 'Item B', quantidade: 2 }, { descricao: 'Item C', quantidade: 3 }] });
    const tid = tres.corpo.id;
    const codT = (await chamar('apr', 'GET', `/solicitacoes/${tid}`)).corpo.solicitacao.codigo;
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${tid}/acao`, { acao: 'aprovar', recusar: [2] })).status, 400); // sem motivo
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${tid}/acao`, { acao: 'aprovar', comentario: 'x', recusar: [1, 2, 3] })).status, 400); // todos: reprovar
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${tid}/acao`, { acao: 'aprovar', comentario: 'x', recusar: [9] })).status, 400);
    const mailT = emails.filter((e) => e.para === 'apr@x.com' && e.assunto.includes(codT)).pop();
    assert.match(mailT.html, /acao=itens"[^>]*>Aprovar recusando algum item/);
    const linkT = linkDe('apr@x.com', codT);
    assert.match((await chamar('x', 'GET', linkT)).corpo.toString(), /class="rec" value="2"/);
    const okT = await chamar('x', 'POST', linkT, { acao: 'aprovar', comentario: 'já tem no estoque', recusar: [2] });
    assert.equal(okT.status, 200);
    assert.match(okT.corpo.mensagem, /aprovada, sem 1 item\(ns\) recusado/);
    const dT = (await chamar('apr', 'GET', `/solicitacoes/${tid}`)).corpo;
    assert.equal(dT.solicitacao.status, 'aprovada');
    assert.deepEqual(dT.itens.map((i) => [i.ordem, i.situacao || null, i.situacao_motivo || null]), [[1, null, null], [2, 'recusado', 'já tem no estoque'], [3, null, null]]);
    assert.ok(dT.historico.some((h) => /aprovada pelo e-mail.*sem o item 2\. Item B \(recusado\)/.test(h.acao) && h.comentario === 'já tem no estoque'));
    const cotT = (await chamar('adm', 'POST', `/solicitacoes/${tid}/cotacao`, {})).corpo.id;
    const fT = (await chamar('adm', 'POST', `/cotacoes/${cotT}/fornecedores`, { nome: 'Forn T' })).corpo.id;
    const gT = lerXlsx((await chamar('adm', 'GET', `/cotacoes/${cotT}/planilha?fornecedor=${fT}`)).corpo).flat().map(String);
    assert.ok(gT.includes('Item A') && gT.includes('Item C') && !gT.includes('Item B'));
    // estoque com a máquina de uso (opcional): guarda a máquina como na aplicação direta; sem ela, também vale
    const est = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', ponto_estoque_id: 1, imobilizado_id: 197708, itens: [{ descricao: 'Filtro', quantidade: 2 }] });
    const dest = (await chamar('sol', 'GET', `/solicitacoes/${est.corpo.id}`)).corpo;
    assert.deepEqual([dest.solicitacao.tipo, dest.imobilizado.codigo, dest.solicitacao.imobilizado_descricao], ['estoque', 'IMOB0036', 'PLANTADEIRA MOMENTUM 30F']);
    const est2 = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', itens: [{ descricao: 'Filtro', quantidade: 2 }] });
    assert.equal((await chamar('sol', 'GET', `/solicitacoes/${est2.corpo.id}`)).corpo.imobilizado, null);
    for (const x of [est, est2]) {
      const cod = (await chamar('sol', 'GET', `/solicitacoes/${x.corpo.id}`)).corpo.solicitacao.codigo;
      assert.equal((await chamar('sol', 'POST', `/solicitacoes/${x.corpo.id}/excluir`, { confirmacao: cod })).status, 200);
    }
    // link de aprovação copiado: a página do quadro para o aprovador da vez, sem e-mail; decide "pelo link"
    const lk = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'urgente', ponto_estoque_id: 1, enviar: true, itens: [{ descricao: 'Correia', quantidade: 3 }] });
    const lkId = lk.corpo.id;
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${lkId}/link-aprovacao`, {})).status, 403); // só quem pediu ou o administrador
    await new Promise((r) => setTimeout(r, 350));
    const nEmLk = emails.length;
    const cop = await chamar('sol', 'POST', `/solicitacoes/${lkId}/link-aprovacao`, {});
    assert.equal(cop.status, 200);
    assert.equal(emails.length, nEmLk); // não manda e-mail
    assert.deepEqual(cop.corpo.links.map((x) => x.nome), ['apr@x.com']);
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${lkId}/reenviar-aprovacao`, {})).status, 200); // o link não trava o reenvio do e-mail
    const caminhoLk = new URL(cop.corpo.links[0].link).pathname.replace(/^.*\/sup/, '');
    assert.match(caminhoLk, /^\/aprovacao\/solicitacao-SC-\d{5}\/[\w-]{20,}$/); // o nome diz o que é e o número
    const pagLk = await chamar('x', 'GET', caminhoLk);
    assert.equal(pagLk.status, 200);
    assert.match(pagLk.corpo.toString(), /Correia/);
    assert.match(pagLk.corpo.toString(), /width=device-width/);
    assert.equal((await chamar('x', 'POST', caminhoLk, { acao: 'aprovar', comentario: 'Precisamos para a primeira semana de janeiro' })).status, 200);
    assert.equal((await chamar('x', 'POST', caminhoLk, { acao: 'aprovar' })).status, 409); // uso único
    // o comentário do aprovador fica na solicitação (o comprador vê nas etapas seguintes)
    const solLk = (await chamar('adm', 'GET', `/solicitacoes/${lkId}`)).corpo.solicitacao;
    assert.equal(solLk.aprovacao_obs, 'Precisamos para a primeira semana de janeiro');
    const hLk = (await chamar('sol', 'GET', `/solicitacoes/${lkId}`)).corpo.historico.map((h) => h.acao).join(' | ');
    assert.match(hLk, /Link de aprovação copiado para apr@x\.com/);
    assert.match(hLk, /pelo link/);
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${lkId}/link-aprovacao`, {})).status, 403); // já decidida

    // solicitação de serviço: máquina e horas obrigatórias, só itens da categoria Serviços, sem cotação; o pedido vem depois do serviço feito
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema) VALUES (318407, 'Serviços', 1, 1, '')`);
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, categoria_id, e_categoria, ativo, tipo_sistema) VALUES (318408, 'SERV. MECANICOS', 318407, 0, 1, '')`);
    const servs = (await chamar('sol', 'GET', '/itens?servico=1')).corpo.itens;
    assert.deepEqual(servs.map((x) => [Number(x.id), x.nome, x.unidade]), [[318408, 'SERV. MECANICOS', 'SV']]);
    const itServ = [{ item_id: 318408, descricao: 'SERV. MECANICOS', unidade: 'SV', quantidade: 1, observacao: 'Trocar rolamento da roda' }];
    const baseSv = { tipo: 'servico', prioridade: 'normal', itens: itServ };
    assert.equal((await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, horimetro: 1234.5 })).status, 400); // sem máquina
    await query('UPDATE sscrop_tipos_despesa SET controla_horimetro = 1, ultimo_horimetro = 1200 WHERE id = 197708');
    assert.equal((await chamar('sol', 'GET', '/maquinas?q=IMOB0036')).corpo.maquinas[0].controla_horimetro, 1);
    const semHoras = await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, imobilizado_id: 197708 });
    assert.deepEqual([semHoras.status, semHoras.corpo.error], [400, 'Serviço: esta máquina controla horímetro, informe as horas da máquina.']);
    // implemento sem horímetro (plataforma, arado…): as horas ficam opcionais
    await query(`INSERT INTO sscrop_tipos_despesa (id, nome, e_categoria, ativo, tipo_sistema, imobilizado, tipo_maquina, controla_horimetro) VALUES (197709, 'PLATAFORMA DRAPER', 0, 1, 'M', 'IMOB0099', 'I', 0)`);
    const plat = await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, imobilizado_id: 197709 });
    assert.equal(plat.status, 200, JSON.stringify(plat.corpo));
    assert.equal((await chamar('sol', 'GET', `/solicitacoes/${plat.corpo.id}`)).corpo.solicitacao.horimetro, null);
    assert.equal((await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, imobilizado_id: 197708, horimetro: 1234.5, itens: [{ item_id: 501, descricao: 'FILTRO DE AR', quantidade: 1 }] })).status, 400); // não é serviço
    const sv = await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, imobilizado_id: 197708, horimetro: '1.234,5', enviar: true });
    assert.equal(sv.status, 200, JSON.stringify(sv.corpo));
    const svId = sv.corpo.id;
    // editar até ser aprovada: em aprovação, o dono edita; o link copiado antes deixa de valer
    assert.equal((await chamar('sol', 'GET', `/solicitacoes/${svId}`)).corpo.acoes.editar, true);
    const linkVelho = new URL((await chamar('sol', 'POST', `/solicitacoes/${svId}/link-aprovacao`, {})).corpo.links[0].link).pathname.replace(/^.*\/sup/, '');
    assert.equal((await chamar('apr', 'POST', '/solicitacoes', { ...baseSv, id: svId, imobilizado_id: 197708, horimetro: '1.300', observacao: 'Falha no sistema elétrico', enviar: true })).status, 403); // não é o dono
    const ed = await chamar('sol', 'POST', '/solicitacoes', { ...baseSv, id: svId, imobilizado_id: 197708, horimetro: '1.234,5', observacao: 'Falha no sistema elétrico', enviar: true });
    assert.equal(ed.status, 200, JSON.stringify(ed.corpo));
    let dsv = (await chamar('sol', 'GET', `/solicitacoes/${svId}`)).corpo;
    assert.deepEqual([dsv.solicitacao.status, dsv.solicitacao.observacao], ['em_aprovacao', 'Falha no sistema elétrico']);
    assert.ok(dsv.historico.some((h) => /editada durante a aprovação/.test(h.acao)));
    assert.notEqual((await chamar('x', 'POST', linkVelho, { acao: 'aprovar' })).status, 200); // a versão antiga não se aprova mais
    dsv = (await chamar('sol', 'GET', `/solicitacoes/${svId}`)).corpo;
    assert.deepEqual([dsv.solicitacao.tipo, Number(dsv.solicitacao.horimetro), dsv.imobilizado.codigo], ['servico', 1234.5, 'IMOB0036']);
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${svId}/acao`, { acao: 'aprovar' })).status, 200);
    dsv = (await chamar('cp1', 'GET', `/solicitacoes/${svId}`)).corpo;
    assert.equal(dsv.etapa, 'servico');
    assert.equal(dsv.acoes.cotar, false);
    assert.equal(dsv.acoes.pedido_servico, true);
    assert.equal((await chamar('cp1', 'POST', `/solicitacoes/${svId}/cotacao`, {})).status, 409); // serviço não tem cotação
    assert.equal((await chamar('cp1', 'POST', `/solicitacoes/${svId}/pedido-servico`, { fornecedor: 'Oficina X', itens: [] })).status, 400); // sem valor
    const ps = await chamar('cp1', 'POST', `/solicitacoes/${svId}/pedido-servico`, { fornecedor: 'Oficina X', documento: '12345678000199', itens: [{ ordem: 1, preco_unitario: '850,00' }],
      arquivo: { nome: 'os.pdf', tipo: 'application/pdf', base64: Buffer.from('%PDF-1.4').toString('base64') } });
    assert.equal(ps.status, 200, JSON.stringify(ps.corpo));
    dsv = (await chamar('cp1', 'GET', `/solicitacoes/${svId}`)).corpo;
    assert.deepEqual([dsv.solicitacao.status, dsv.etapa, dsv.acoes.pedido_servico], ['em_pedido', 'aprovacao_pedido', false]);
    assert.ok(dsv.historico.some((h) => /Serviço feito: pedido PC-\d+ lançado \(Oficina X, R\$ 850,00\) com arquivo/.test(h.acao)));
    assert.equal((await chamar('apr', 'POST', `/pedidos/${ps.corpo.id}/acao`, { acao: 'aprovar' })).status, 200);
    dsv = (await chamar('adm', 'GET', `/solicitacoes/${svId}`)).corpo;
    assert.equal(dsv.etapa, 'concluida');
    assert.ok(!(await chamar('adm', 'GET', '/logistica')).corpo.pedidos.some((p) => p.id === ps.corpo.id)); // serviço não passa pelo recebimento

    // aprovada e devolvida ao rascunho (Rejeitar): só quem tem a permissão, até gerar pedido; a cotação é descartada
    const pRej = await chamar('adm', 'POST', '/perfis', { nome: 'Rejeita aprovada', permissoes: ['rejeitar_aprovada.editar'] });
    assert.equal((await chamar('adm', 'POST', '/usuarios', { nome: 'Rej', email: 'rej@x.com', senha: '123456', perfis: [pRej.corpo.id] })).status, 200);
    assert.equal((await chamar('rej', 'POST', '/entrar', { email: 'rej@x.com', senha: '123456' })).status, 200);
    const rj = await chamar('sol', 'POST', '/solicitacoes', { tipo: 'estoque', prioridade: 'normal', enviar: true, itens: [{ descricao: 'Parafuso', unidade: 'UN', quantidade: 10 }] });
    assert.equal(rj.status, 200, JSON.stringify(rj.corpo));
    const rjId = rj.corpo.id;
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${rjId}/acao`, { acao: 'aprovar' })).status, 200);
    assert.equal((await chamar('cp1', 'POST', `/solicitacoes/${rjId}/cotacao`, {})).status, 200);
    assert.equal((await chamar('apr', 'GET', `/solicitacoes/${rjId}`)).corpo.acoes.rejeitar, false); // sem a permissão
    assert.equal((await chamar('apr', 'POST', `/solicitacoes/${rjId}/acao`, { acao: 'rejeitar', comentario: 'x' })).status, 403);
    assert.equal((await chamar('rej', 'GET', `/solicitacoes/${rjId}`)).corpo.acoes.rejeitar, true);
    assert.equal((await chamar('rej', 'POST', `/solicitacoes/${rjId}/acao`, { acao: 'rejeitar' })).status, 400); // pede motivo
    assert.equal((await chamar('rej', 'POST', `/solicitacoes/${rjId}/acao`, { acao: 'rejeitar', comentario: 'Faltou a medida do parafuso' })).status, 200);
    let drj = (await chamar('sol', 'GET', `/solicitacoes/${rjId}`)).corpo;
    assert.deepEqual([drj.solicitacao.status, drj.etapa, drj.cotacao, drj.solicitacao.motivo, drj.acoes.editar, drj.acoes.enviar],
      ['rascunho', 'rascunho', null, 'Faltou a medida do parafuso', true, true]);
    assert.ok(drj.historico.some((h) => /^Devolvida ao rascunho de .* depois de aprovada \(cotação CT-\d+ descartada\)$/.test(h.acao) && h.usuario_nome === 'Rej'));
    assert.equal((await chamar('sol', 'GET', '/painel')).corpo.cards.find((c) => c.id === rjId).acao, 'Corrigir e reenviar');
    // corrige e envia de novo: volta à aprovação
    assert.equal((await chamar('sol', 'POST', `/solicitacoes/${rjId}/acao`, { acao: 'enviar' })).status, 200);
    drj = (await chamar('apr', 'GET', `/solicitacoes/${rjId}`)).corpo;
    assert.deepEqual([drj.solicitacao.status, drj.acoes.aprovar], ['em_aprovacao', true]);
    // com pedido gerado (serviço com pedido em aprovação/aprovado), não rejeita
    assert.equal((await chamar('rej', 'POST', `/solicitacoes/${svId}/acao`, { acao: 'rejeitar', comentario: 'x' })).status, 409);

    // lista geral: o administrador vê tudo; o solicitante, as dele e os pedidos delas; sem acesso, nada
    const lAdm = (await chamar('adm', 'GET', '/lista')).corpo;
    assert.equal(lAdm.solicitacoes.length, (await chamar('adm', 'GET', '/painel')).corpo.cards.length);
    const lPs = lAdm.pedidos.find((p) => p.id === ps.corpo.id);
    assert.deepEqual([lPs.fornecedor, lPs.direto, lPs.status, /^SC-/.test(lPs.solicitacao), /^PC-/.test(lPs.codigo)], ['Oficina X', false, 'aprovado', true, true]);
    assert.equal(lAdm.solicitacoes.find((c) => c.id === rjId).status_nome, 'Em aprovação');
    // itens de cada solicitação e pedido, para o filtro "Item" da lista
    assert.ok(lPs.itens_txt.length > 0 && lAdm.solicitacoes.every((c) => Array.isArray(c.itens_txt)));
    assert.ok(lAdm.solicitacoes.some((c) => c.itens_txt.length > 0));
    const lSol = (await chamar('sol', 'GET', '/lista')).corpo;
    assert.ok(lSol.solicitacoes.every((c) => c.solicitante === 'sol@x.com' || c.acao));
    assert.ok(lSol.pedidos.some((p) => p.id === ps.corpo.id));
    const itPs = await chamar('sol', 'GET', `/lista/pedidos/${ps.corpo.id}/itens`);
    assert.equal(itPs.status, 200);
    assert.equal(itPs.corpo.itens.length, 1);
    const lRej = (await chamar('rej', 'GET', '/lista')).corpo;
    assert.deepEqual([lRej.solicitacoes.length, lRej.pedidos.length], [0, 0]);
    assert.equal((await chamar('rej', 'GET', `/lista/pedidos/${ps.corpo.id}/itens`)).status, 404);
    // etapa do pedido na lista geral: serviço à parte (sem recebimento)
    assert.equal(lPs.situacao, 'servico');
    // pedido da solicitação aprovado: o comprador não cancela mais (só o administrador, com motivo)
    assert.equal((await chamar('cp1', 'POST', `/pedidos/${ps.corpo.id}/acao`, { acao: 'cancelar', comentario: 'x' })).status, 403);
    assert.equal((await chamar('adm', 'POST', `/pedidos/${ps.corpo.id}/acao`, { acao: 'cancelar' })).status, 400);
  } finally {
    srv.close();
    await db.close();
  }
});

test('logística: saldos por item e situação do pedido', () => {
  const itens = [{ ordem: 1, quantidade: 10 }, { ordem: 2, quantidade: 5 }];
  let sd = F.saldosPedido(itens);
  assert.equal(F.situacaoLogistica(sd), 'a_receber');
  sd = F.saldosPedido(itens, [{ ordem: 1, quantidade: 4 }]);
  assert.deepEqual([sd[0].a_receber, sd[0].no_almox], [6, 4]);
  assert.equal(F.situacaoLogistica(sd), 'no_almox');
  sd = F.saldosPedido(itens, [{ ordem: 1, quantidade: 10 }, { ordem: 2, quantidade: 5 }], [{ ordem: 1, quantidade: 10, entregue: 1 }, { ordem: 2, quantidade: 5, entregue: 0 }]);
  assert.equal(sd[1].em_transito, 5);
  assert.equal(F.situacaoLogistica(sd), 'em_transito');
  sd = F.saldosPedido(itens, [{ ordem: 1, quantidade: 4 }], [{ ordem: 1, quantidade: 4, entregue: 1 }]);
  assert.equal(F.situacaoLogistica(sd), 'parcial'); // entregou o que veio, falta chegar o resto
  // na chegada vale o conferido; a diferença fica registrada
  sd = F.saldosPedido(itens, [{ ordem: 1, quantidade: 10 }], [{ ordem: 1, quantidade: 10, entregue: 1, quantidade_recebida: 9 }]);
  assert.deepEqual([sd[0].entregue, sd[0].dif_chegada, sd[0].em_transito, sd[0].no_almox], [9, 1, 0, 0]);
  // destino = almoxarifado: receber já é entregar
  sd = F.saldosPedido(itens, [{ ordem: 1, quantidade: 10 }, { ordem: 2, quantidade: 5 }], [], { noDestino: true });
  assert.deepEqual([sd[0].no_almox, sd[0].entregue], [0, 10]);
  assert.equal(F.situacaoLogistica(sd), 'entregue');
});

test('NF do pedido: com CNPJ só a mesma raiz; sem CNPJ, nome sem palavras genéricas (LTDA, MAQUINAS...)', () => {
  const notas = [
    { chave: 'a', fornecedor: 'Agrosul Maquinas Ltda', fornecedor_doc: '40512337000445', emissao: '2099-01-02', valor_total: 100, itens: [] },
    { chave: 'b', fornecedor: 'Campoeste Maquinas Ltda', fornecedor_doc: '40355474000170', emissao: '2099-01-02', valor_total: 100, itens: [] },
    { chave: 'c', fornecedor: 'HOTEL LIMA LTDA', fornecedor_doc: '33340724000133', emissao: '2099-01-02', valor_total: 100, itens: [] },
  ];
  const comDoc = F.sugerirNotas({ fornecedor: 'Agrosul Maquinas Ltda', documento: '40.512.337/0001-00', valor_brl: 100, criado_em: '2099-01-01' }, [], notas);
  assert.deepEqual(comDoc.map((n) => n.chave), ['a']);
  const semDoc = F.sugerirNotas({ fornecedor: 'Agrosul Maquinas Ltda', valor_brl: 100, criado_em: '2099-01-01' }, [], notas);
  assert.deepEqual(semDoc.map((n) => n.chave), ['a']);
});

test('sugestão de frete: mesmo fornecedor, depois cidade, depois UF; compras de valor parecido', () => {
  const { sugerirFrete } = require('../server/suprimentos/frete');
  const h = (documento, cidade, uf, vp, vf, origem = 'nota') => ({ origem, data: '2026-10-01', numero: '1', fornecedor: 'X', documento, cidade, uf, valor_produtos: vp, valor_frete: vf });
  const hist = [
    h('11222333000144', 'Barreiras', 'BA', 1000, 50), h('11222333000225', 'Barreiras', 'BA', 10000, 200),
    h('11222333000144', null, null, 100000, 1000, 'pedido'), // pedido do portal: cidade pela raiz
    h('99888777000166', 'Barreiras', 'BA', 2000, 60), h('55444333000122', 'Salvador', 'BA', 3000, 300),
    h('12312312000100', 'Goiânia', 'GO', 1000, 900), // frete acima de 50%: fora
  ];
  const a = sugerirFrete(hist, { documento: '11.222.333/0009-99', valor: 5000 });
  assert.equal(a.nivel, 'fornecedor'); assert.equal(a.n, 3); assert.equal(a.pct, 2); // mediana de 5%, 2%, 1%
  const b = sugerirFrete(hist, { documento: '11222333000144', valor: 12000 });
  assert.equal(b.n, 3); // só 1 compra de valor parecido (10 mil): não basta, usa todas
  const c = sugerirFrete(hist, { documento: '77777777000177', cidade: 'BARREIRAS', uf: 'ba', valor: 1000 });
  assert.equal(c.nivel, 'cidade'); assert.equal(c.n, 4);
  const u = sugerirFrete(hist, { documento: '77777777000177', cidade: 'Ilhéus', uf: 'BA', valor: 1000 });
  assert.equal(u.nivel, 'uf'); assert.equal(u.n, 3); assert.match(u.descricao, /valor parecido/); // 1, 2 e 3 mil
  assert.equal(sugerirFrete(hist, { documento: '77777777000177', cidade: 'Goiânia', uf: 'GO', valor: 1000 }), null);
});

test('NF-e: totais do XML para o histórico de fretes e cidade do fornecedor na lista', () => {
  const { totaisDoXml, notaNfe } = require('../server/notas');
  const xml = '<NFe><infNFe><dest><enderDest><xMun>Formosa do Rio Preto</xMun><UF>BA</UF></enderDest></dest>'
    + '<total><ICMSTot><vProd>1000.00</vProd><vFrete>35.50</vFrete><vNF>1035.50</vNF></ICMSTot></total><transp><modFrete>0</modFrete></transp></infNFe></NFe>';
  assert.deepEqual(totaisDoXml(xml), { valor_frete: 35.5, valor_produtos: 1000, mod_frete: '0', entrega_cidade: 'Formosa do Rio Preto', entrega_uf: 'BA' });
  assert.equal(totaisDoXml('<x/>'), null);
  const n = notaNfe({ id: 1, emission_date: '2026-12-01', person_br: { name: 'Maxum', city: 'CORRENTINA', state: 'BA', cpf_cnpj: '1' }, nfe_issuer: {} });
  assert.deepEqual([n.fornecedor_cidade, n.fornecedor_uf], ['CORRENTINA', 'BA']);
});

test('cotação em imagem: leitura pela IA (cliente falso), mesmo formato do PDF', async () => {
  const { lerCotacaoIA, normalizarLeitura, tipoDoArquivo } = require('../server/suprimentos/ia');
  assert.equal(tipoDoArquivo('foto.JPG'), 'image/jpeg');
  assert.equal(tipoDoArquivo('x.docx'), null);
  let pedido = null;
  const resposta = { itens: [
    { codigo: 'A1', descricao: 'FILTRO DE OLEO', unidade: 'UN', quantidade: 4, preco_unitario: 252.37, valor_total: 1009.48 },
    { codigo: null, descricao: 'CORREIA', unidade: 'PC', quantidade: 2, preco_unitario: null, valor_total: 90 }, // unitário pelo total
    { codigo: null, descricao: 'TOTAL', unidade: null, quantidade: null, preco_unitario: null, valor_total: 1099.48 }, // sem qtd: fora
  ], condicoes: { moeda: 'R$', condicao_pagamento: '28 dias', validade: '2026-12-30', prazo_entrega_dias: 5, frete: 'FOB', valor_frete: 0, valor_desconto: 10 } };
  const cliente = { beta: { messages: { create: async (p) => { pedido = p; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(resposta) }] }; } } } };
  const r = await lerCotacaoIA(Buffer.from('img'), 'orcamento.png', { cliente });
  assert.equal(pedido.model, 'claude-opus-5-5');
  assert.equal(pedido.messages[0].content[0].type, 'image');
  assert.equal(pedido.messages[0].content[0].source.media_type, 'image/png');
  assert.equal(pedido.output_config.format.type, 'json_schema');
  assert.deepEqual(r.itens.map((i) => [i.descricao, i.quantidade, i.preco_unitario]), [['FILTRO DE OLEO', 4, 252.37], ['CORREIA', 2, 45]]);
  assert.deepEqual([r.condicoes.frete, r.condicoes.valor_frete, r.condicoes.valor_desconto, r.condicoes.validade], ['FOB', null, 10, '2026-12-30']);
  assert.equal(r.pela_ia, true);
  await lerCotacaoIA(Buffer.from('%PDF'), 'scan.pdf', { cliente });
  assert.equal(pedido.messages[0].content[0].type, 'document');
  const recusa = { beta: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } };
  await assert.rejects(lerCotacaoIA(Buffer.from('x'), 'a.jpg', { cliente: recusa }), /Digite os preços/);
  assert.equal(normalizarLeitura({ itens: [], condicoes: { validade: '30 dias' } }).condicoes.validade, null);
  // desconto do item (coluna de desconto): o preço fica sem ele e o desconto entra no valor_desconto (como no PDF)
  const comDesc = normalizarLeitura({ itens: [{ codigo: '74641R61BR', descricao: 'AMBRA 10W40 (1X20L)', unidade: null, quantidade: 1, preco_unitario: 1221.92, desconto: 195.51, valor_total: 1026.41 }],
    condicoes: { valor_desconto: 195.51 } }); // a IA repetiu o desconto do item no geral: conta uma vez
  assert.deepEqual([comDesc.itens[0].preco_unitario, comDesc.itens[0].desconto, comDesc.condicoes.valor_desconto], [1221.92, 195.51, 195.51]);
  // desconto que não fecha com o total da linha: o preço vira o líquido (total ÷ quantidade)
  const naoFecha = normalizarLeitura({ itens: [{ codigo: null, descricao: 'X', unidade: 'UN', quantidade: 2, preco_unitario: 100, desconto: 50, valor_total: 180 }], condicoes: {} });
  assert.deepEqual([naoFecha.itens[0].preco_unitario, naoFecha.itens[0].desconto, naoFecha.condicoes.valor_desconto], [90, undefined, null]);
});


test('busca de fornecedores: notas de compra e cadastro de pessoas da SSCrop (fornecedor/transportadora), sem repetir CNPJ', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { criarRepoSuprimentos } = require('../server/suprimentos/repo');
  const db = new PGlite();
  await db.exec(fs.readFileSync(path.join(__dirname, '..', 'sql', 'postgres.sql'), 'utf8'));
  const query = async (sql, params) => (await db.query(sql, params)).rows;
  await query(`INSERT INTO sscrop_notas_compra (chave, tipo, numero, emissao, fornecedor, fornecedor_doc, valor_total)
    VALUES ('N1', 'nfe', 1, '2026-12-01', 'Oeste Pneus Ltda', '13536803000530', 100)`);
  await query(`INSERT INTO sscrop_pessoas (id, nome, documento, tipo) VALUES
    (1, 'Hc Pneus S/A', '00.000.802/0053-22', 'V'), (2, 'Oeste Pneus Ltda', '13.536.803/0005-30', 'V'),
    (3, 'Funcionario Pneus', '111.222.333-44', 'E'), (4, 'Cliente Pneus', '22.333.444/0001-55', 'C'), (5, 'Transportes Pneus', '33.444.555/0001-66', 'T')`);
  const repo = criarRepoSuprimentos({ query });
  const nomes = async (t) => (await repo.fornecedoresConhecidos(t)).map((f) => f.nome);
  assert.deepEqual(await nomes('pneus'), ['Oeste Pneus Ltda', 'Hc Pneus S/A', 'Transportes Pneus']); // compra antes; sem funcionário/cliente; sem repetir
  assert.deepEqual(await nomes('00000802005322'), ['Hc Pneus S/A']);
  assert.deepEqual(await nomes('00.000.802/0053-22'), ['Hc Pneus S/A']);
  assert.deepEqual(await nomes('111.222'), []);
  await db.close();
});

test('recebimento em duas linhas do perfil (no CD / na fazenda); marcas antigas valem como as novas', () => {
  const comPerfil = (permissoes) => ({ papeis: '', perfis: 'p1', permissoes });
  const cd = comPerfil('recebimento_cd.ver,recebimento_cd.incluir');
  assert.deepEqual([F.pode(cd, 'recebimento', 'ver'), F.pode(cd, 'recebimento', 'incluir'), F.pode(cd, 'recebimento', 'editar')], [true, true, false]);
  const faz = comPerfil('recebimento_fazenda.incluir');
  assert.deepEqual([F.pode(faz, 'recebimento', 'ver'), F.pode(faz, 'recebimento', 'incluir'), F.pode(faz, 'recebimento', 'editar'), F.tem(faz, 'almoxarife')], [true, false, true, true]);
  // perfil antigo: "Recebimento e envio · Editar" vira "Recebimento na fazenda"
  assert.deepEqual(F.permissoesValidas('recebimento.ver,recebimento.editar').split(',').sort(), ['recebimento_cd.ver', 'recebimento_fazenda.incluir', 'recebimento_fazenda.ver']);
  assert.ok(!F.RECURSOS.recebimento && F.RECURSOS.recebimento_cd && F.RECURSOS.recebimento_fazenda);
});
