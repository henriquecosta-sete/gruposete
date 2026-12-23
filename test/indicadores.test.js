'use strict';
/** Painel de compras (server/suprimentos/indicadores.js): cálculo puro com dados montados à mão. */

const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../server/suprimentos/indicadores');

const dados = () => ({
  fazendas: [{ id: 1, nome: 'Fazenda A' }],
  solicitacoes: [
    { id: 's1', prioridade: 'urgente', status: 'concluida', fazenda_id: 1, enviado_em: '2026-12-01T12:00:00Z', aprovado_em: '2026-12-02T12:00:00Z' },
    { id: 's2', prioridade: 'normal', status: 'aprovada', fazenda_id: 1, enviado_em: '2026-12-03T12:00:00Z', aprovado_em: '2026-12-03T18:00:00Z' },
  ],
  solItens: [{ solicitacao_id: 's1', ordem: 1, quantidade: 10 }],
  pedidos: [
    // fluxo: cotação c1 com 3 propostas no item 1 (10, 12, 14) → escolhido 10; média 12 → economia (12−10)×10 = 20
    { id: 'p1', numero: 1, solicitacao_id: 's1', cotacao_id: 'c1', fornecedor_id: 'f1', fornecedor: 'Forn 1', documento: '111', valor_total: 100, status: 'faturado',
      criado_em: '2026-12-04T12:00:00Z', aprovado_em: '2026-12-05T12:00:00Z', direto: 0, fazenda_id: 1, tipo: 'estoque', prazo_entrega_dias: 2, lancado_por: 'Comprador X', nota_chave: 'k' },
    // direto: fora dos compradores, sem nota
    { id: 'p2', numero: 2, solicitacao_id: null, fornecedor: 'Forn 2', documento: '222', valor_total: 300, status: 'aprovado', criado_em: '2026-12-06T12:00:00Z',
      aprovado_em: '2026-12-06T12:00:00Z', direto: 1, fazenda_id: 1, tipo: 'aplicacao', responsavel: 'Fulano', lancado_por: 'Lançador' },
    // reprovado: fora dos totais
    { id: 'p3', numero: 3, solicitacao_id: 's2', valor_total: 50, status: 'reprovado', criado_em: '2026-12-07T12:00:00Z', direto: 0, fazenda_id: 1 },
  ],
  cotFornecedores: [{ id: 'f1', cotacao_id: 'c1', respondeu: 1 }, { id: 'f2', cotacao_id: 'c1', respondeu: 1 }, { id: 'f3', cotacao_id: 'c1', respondeu: 1 }],
  precos: [
    { cotacao_id: 'c1', fornecedor_id: 'f1', ordem: 1, preco_unitario: 10, quantidade: 10, escolhido: 1 },
    { cotacao_id: 'c1', fornecedor_id: 'f2', ordem: 1, preco_unitario: 12, quantidade: 10, escolhido: 0 },
    { cotacao_id: 'c1', fornecedor_id: 'f3', ordem: 1, preco_unitario: 14, quantidade: 10, escolhido: 0 },
  ],
  recebimentos: [{ pedido_id: 'p1', recebido_em: '2026-12-06T12:00:00Z' }], // 1 dia depois: no prazo (2 dias)
  conferencias: [{ pedido_id: 'p1', divergencia: 'ok' }, { pedido_id: 'p1', divergencia: 'falta' }],
  pedItens: [{ pedido_id: 'p1', item_id: 5, descricao: 'FILTRO DE AR', unidade: 'UN', quantidade: 10, preco_unitario: 10, categoria: 'Filtros' }, { pedido_id: 'p2', item_id: null, quantidade: 1, preco_unitario: 300 }],
});

test('painel de compras: fora dos compradores, economia, concorrência, ciclo, prazo e abertos', () => {
  const r = I.montarIndicadores(dados(), { periodo: { de: '2026-12-01', ate: '2026-12-31' }, hoje: new Date('2026-12-20T12:00:00Z') });
  assert.equal(r.resumo.valor, 400);
  assert.equal(r.resumo.pedidos, 2);
  assert.equal(r.resumo.reprovados, 1);
  assert.deepEqual([r.fora.n, r.fora.valor, r.fora.pct_valor, r.fora.pct_n], [1, 300, 75, 50]);
  assert.equal(r.fora.por_responsavel[0].nome, 'Fulano');
  assert.equal(r.fora.lista[0].lancado_por, 'Lançador');
  assert.deepEqual([r.economia.valor, r.economia.base, r.economia.pct, r.economia.acima_menor], [20, 120, 16.7, 0]);
  // escolhido acima do menor preço: lista com item, fornecedor, preço da compra e menor preço cotado
  const d3 = dados();
  d3.precos[0].preco_unitario = 13; // escolhido 13; menor 12 (f2)
  d3.cotFornecedores[1].nome = 'Forn Barato';
  d3.solItens[0].descricao = 'FILTRO DE AR';
  const e3 = I.montarIndicadores(d3, { periodo: { de: '2026-12-01', ate: '2026-12-31' } }).economia;
  assert.deepEqual(e3.itens_acima.map((x) => [x.item, x.fornecedor, x.preco, x.menor_preco, x.menor_fornecedor, x.diferenca]),
    [['FILTRO DE AR', 'Forn 1', 13, 12, 'Forn Barato', 10]]);
  assert.equal(r.concorrencia.tres.n, 1);
  // regra de concorrência: padrão 3 propostas sempre; parametrizada por mínimo e valor a partir do qual vale
  assert.deepEqual([r.concorrencia.regra.minimo, r.concorrencia.regra.sujeitos, r.concorrencia.regra.conformes, r.concorrencia.regra.pct_valor, r.concorrencia.regra.fora.length], [3, 1, 1, 100, 0]);
  const per = { periodo: { de: '2026-12-01', ate: '2026-12-31' } };
  const r4 = I.montarIndicadores(dados(), { ...per, regra: { minimo: 4, a_partir_de: 0 } }).concorrencia.regra;
  assert.deepEqual([r4.conformes, r4.pct_valor, r4.fora.map((p) => [p.numero, p.propostas, p.valor])], [0, 0, [[1, 3, 100]]]);
  const r5 = I.montarIndicadores(dados(), { ...per, regra: { minimo: 4, a_partir_de: 150 } }).concorrencia.regra;
  assert.deepEqual([r5.sujeitos, r5.dispensados, r5.valor_dispensado, r5.fora.length, r5.pct_valor], [0, 1, 100, 0, null]);
  assert.deepEqual(I.regraConcorrencia({ minimo: 'x', a_partir_de: -1 }), { minimo: 3, a_partir_de: 0 });
  assert.equal(r.ciclo.pedido.mediana, 4); // enviada 01/12 → pedido aprovado 05/12
  assert.equal(r.ciclo.etapas.find((e) => e.chave === 'entrega').mediana, 1);
  assert.deepEqual([r.entrega.com_prazo, r.entrega.no_prazo, r.entrega.pct], [1, 1, 100]);
  assert.deepEqual([r.conferencia.itens, r.conferencia.divergentes], [2, 1]);
  assert.deepEqual([r.sem_nf.n, r.sem_nf.valor], [1, 300]);
  assert.equal(r.resumo.pct_urgentes, 50);
  assert.equal(r.abertos.sol_aguardando_compra, 1);
  assert.equal(r.abertos.a_receber, 1);
  // categoria do item (cadastro da SSCrop); sem item_id: "Item sem cadastro"
  assert.deepEqual(r.categorias.map((c) => [c.nome, c.valor, c.n, c.pct]), [['Item sem cadastro', 300, 1, 75], ['Filtros', 100, 1, 25]]);
  assert.deepEqual(r.categorias[1].fornecedores.map((f) => [f.nome, f.valor, f.n, f.pct]), [['Forn 1', 100, 1, 100]]);
  assert.deepEqual(r.categorias[1].fornecedores[0].itens.map((i) => [i.nome, i.unidade, i.quantidade, i.preco_medio, i.valor, i.pedidos]), [['FILTRO DE AR', 'UN', 10, 10, 100, [1]]]);
  // concorrência soma 100% do valor com o pedido direto (sem cotação)
  assert.deepEqual([r.concorrencia.sem.n, r.concorrencia.sem.pct_valor, r.concorrencia.tres.pct_valor], [1, 75, 25]);
  // ranking: quantos pedidos de cada tipo em cada fornecedor
  const f2 = r.fornecedores.find((f) => f.nome === 'Forn 2');
  assert.deepEqual([f2.n, f2.tipos], [1, { aplicacao: { n: 1, valor: 300 } }]);
  // máquina: Estoque não entra (a máquina é só referência); Aplicação direta entra
  const d2 = dados();
  d2.pedidos[0].maquina = 'TRATOR'; d2.pedidos[0].maquina_codigo = 'IMOB1'; // p1 é Estoque
  d2.pedidos[1].maquina = 'TRATOR'; d2.pedidos[1].maquina_codigo = 'IMOB2'; // p2 é Aplicação direta
  const r3 = I.montarIndicadores(d2, { periodo: { de: '2026-12-01', ate: '2026-12-31' } });
  assert.deepEqual(r3.maquinas.map((m) => [m.chave, m.valor]), [['IMOB2', 300]]); // o direto (aplicação) ainda não chegou: conta
});

test('painel de compras: fora do período não entra; período pelos atalhos', () => {
  const r = I.montarIndicadores(dados(), { periodo: { de: '2027-01-01', ate: '2027-01-31' } });
  assert.equal(r.resumo.pedidos, 0);
  assert.equal(r.fora.pct_valor, null);
  const hoje = new Date('2026-12-22T15:00:00Z');
  assert.deepEqual(I.periodo({ atalho: 'mes' }, hoje), { de: '2026-12-01', ate: '2026-12-22', atalho: 'mes' });
  assert.equal(I.periodo({ atalho: '30' }, hoje).de, '2026-11-23');
});
